// A store file is written to a temporary file first and then moved into place, so an app killed mid-write keeps the
// last complete store. Both Expo file APIs are covered, backed by `fs.files`.
const { fs } = vi.hoisted(() => ({
  fs: {
    files: {} as Record<string, string>,
    // Set to cut the next write off after this many characters, as if the app were killed mid-write.
    cutNextWriteAt: undefined as number | undefined,
    // Set to fail the next move, as if the app were killed after deleting the old file.
    failNextMove: false,
    legacy: false,
    // Microtasks a read of a path waits before it looks at the file, so one read can land after a move another missed.
    readHops: {} as Record<string, number>,
    async read(path: string): Promise<string> {
      for (let hop = 0; hop < (this.readHops[path] ?? 0); hop++) {
        await Promise.resolve()
      }
      if (!(path in this.files)) {
        throw new Error('missing file')
      }
      return this.files[path]
    },
    write(path: string, content: string): void {
      if (this.cutNextWriteAt !== undefined) {
        this.files[path] = content.slice(0, this.cutNextWriteAt)
        this.cutNextWriteAt = undefined
        throw new Error('killed mid-write')
      }
      this.files[path] = content
    },
    // Lands on a later tick, as a native move does, so moves of one file can interleave.
    async move(from: string, to: string): Promise<void> {
      for (let hop = 0; hop < 5; hop++) {
        await Promise.resolve()
      }
      if (this.failNextMove) {
        this.failNextMove = false
        throw new Error('killed before the move')
      }
      if (!(from in this.files)) {
        throw new Error('missing source')
      }
      this.files[to] = this.files[from]
      delete this.files[from]
    },
  },
}))

vi.mock('../src/optional/OptionalExpoFileSystem', () => {
  class File {
    path: string
    constructor(directory: { uri: string }, name: string) {
      this.path = directory.uri + name
    }
    get exists(): boolean {
      return this.path in fs.files
    }
    text(): Promise<string> {
      return fs.read(this.path)
    }
    async write(content: string): Promise<void> {
      fs.write(this.path, content)
    }
    delete(): void {
      delete fs.files[this.path]
    }
    async move(destination: File): Promise<void> {
      if (destination.exists) {
        throw new Error('destination exists')
      }
      await fs.move(this.path, destination.path)
      this.path = destination.path
    }
  }
  return {
    OptionalExpoFileSystem: new Proxy(
      {},
      {
        get: (_target, key) =>
          fs.legacy
            ? undefined
            : ({ Paths: { document: { uri: 'doc/' } }, File } as Record<string | symbol, unknown>)[key],
      }
    ),
  }
})

vi.mock('../src/optional/OptionalExpoFileSystemLegacy', () => ({
  OptionalExpoFileSystemLegacy: new Proxy(
    {},
    {
      get: (_target, key) =>
        fs.legacy
          ? (
              {
                documentDirectory: 'doc/',
                readAsStringAsync: (uri: string) => fs.read(uri),
                writeAsStringAsync: async (uri: string, content: string) => fs.write(uri, content),
                deleteAsync: async (uri: string) => {
                  delete fs.files[uri]
                },
                moveAsync: async ({ from, to }: { from: string; to: string }) => {
                  if (to in fs.files) {
                    throw new Error('destination exists')
                  }
                  await fs.move(from, to)
                },
              } as Record<string | symbol, unknown>
            )[key]
          : undefined,
    }
  ),
}))
vi.mock('../src/optional/OptionalAsyncStorage', () => ({ OptionalAsyncStorage: undefined }))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

import { buildOptimisticAsyncStorage } from '../src/native-deps'

describe.each([
  ['the new Expo file API', false],
  ['the legacy Expo file API', true],
])('store writes with %s', (_name, legacy) => {
  beforeEach(() => {
    fs.files = {}
    fs.cutNextWriteAt = undefined
    fs.failNextMove = false
    fs.legacy = legacy
    fs.readHops = {}
  })

  it('keeps the last complete store when the app is killed mid-write', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"first"}')

    fs.cutNextWriteAt = 5
    await expect(storage.setItem('.posthog-rn.json', '{"distinct_id":"second"}')).rejects.toThrow()

    expect(await storage.getItem('.posthog-rn.json')).toBe('{"distinct_id":"first"}')
  })

  it('reads the new store when the app is killed after the old one was deleted but before the new one was moved in', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"first"}')

    fs.failNextMove = true
    await expect(storage.setItem('.posthog-rn.json', '{"distinct_id":"second"}')).rejects.toThrow()

    expect(await storage.getItem('.posthog-rn.json')).toBe('{"distinct_id":"second"}')
  })

  it('replaces the store and leaves no temporary file behind', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"first"}')
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"second"}')

    expect(fs.files).toEqual({ 'doc/.posthog-rn.json': '{"distinct_id":"second"}' })
    expect(await storage.getItem('.posthog-rn.json')).toBe('{"distinct_id":"second"}')
  })

  it('puts the recovered store back in place, so the next write cut off mid-way keeps it', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"first"}')
    fs.failNextMove = true
    await expect(storage.setItem('.posthog-rn.json', '{"distinct_id":"second"}')).rejects.toThrow()

    expect(await storage.getItem('.posthog-rn.json')).toBe('{"distinct_id":"second"}')
    expect(fs.files).toEqual({ 'doc/.posthog-rn.json': '{"distinct_id":"second"}' })

    fs.cutNextWriteAt = 5
    await expect(storage.setItem('.posthog-rn.json', '{"distinct_id":"third"}')).rejects.toThrow()
    expect(await storage.getItem('.posthog-rn.json')).toBe('{"distinct_id":"second"}')
  })

  it('keeps the last of two writes started together, as two forced persists start them', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"first"}')

    await Promise.all([
      storage.setItem('.posthog-rn.json', '{"distinct_id":"second"}'),
      storage.setItem('.posthog-rn.json', '{"distinct_id":"third"}'),
    ])

    expect(fs.files).toEqual({ 'doc/.posthog-rn.json': '{"distinct_id":"third"}' })
  })

  it('keeps writes to two stores independent', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await Promise.all([
      storage.setItem('.posthog-rn.json', '{"a":1}'),
      storage.setItem('.posthog-rn-logs.json', '{"b":2}'),
    ])

    expect(fs.files).toEqual({ 'doc/.posthog-rn.json': '{"a":1}', 'doc/.posthog-rn-logs.json': '{"b":2}' })
  })

  it('reads the complete temporary file when a move that copies was cut off, and puts it in place', async () => {
    const storage = buildOptimisticAsyncStorage()!
    // Android 7's move copies and then deletes, so a kill mid-move leaves the store cut off and the temporary file whole.
    fs.files['doc/.posthog-rn.json'] = '{"distinct_id":"sec'
    fs.files['doc/.posthog-rn.json.tmp'] = '{"distinct_id":"second"}'

    expect(await storage.getItem('.posthog-rn.json')).toBe('{"distinct_id":"second"}')
    expect(fs.files).toEqual({ 'doc/.posthog-rn.json': '{"distinct_id":"second"}' })
  })

  it('keeps the store when two clients write it a microtask apart', async () => {
    const storageA = buildOptimisticAsyncStorage()!
    const storageB = buildOptimisticAsyncStorage()!
    await storageA.setItem('.posthog-rn.json', '{"distinct_id":"first"}')

    const writeA = storageA.setItem('.posthog-rn.json', '{"distinct_id":"second"}')
    await Promise.resolve()
    const writeB = storageB.setItem('.posthog-rn.json', '{"distinct_id":"third"}')

    await Promise.all([writeA, writeB])
    expect(fs.files).toEqual({ 'doc/.posthog-rn.json': '{"distinct_id":"third"}' })
  })

  it('reads the new store, not nothing, when a read lands between a write deleting the store and moving it in', async () => {
    const storage = buildOptimisticAsyncStorage()!
    await storage.setItem('.posthog-rn.json', '{"distinct_id":"first"}')

    const write = storage.setItem('.posthog-rn.json', '{"distinct_id":"second"}')
    while ('doc/.posthog-rn.json' in fs.files) {
      await Promise.resolve()
    }
    fs.readHops['doc/.posthog-rn.json.tmp'] = 10
    const read = storage.getItem('.posthog-rn.json')

    await write
    expect(await read).toBe('{"distinct_id":"second"}')
  })

  it('puts a recovered temporary file in place before a write started after the read can overwrite it', async () => {
    const storage = buildOptimisticAsyncStorage()!
    fs.files['doc/.posthog-rn.json.tmp'] = '{"distinct_id":"recovered"}'

    const read = storage.getItem('.posthog-rn.json')
    fs.cutNextWriteAt = 5
    const write = storage.setItem('.posthog-rn.json', '{"distinct_id":"new"}')

    await expect(write).rejects.toThrow()
    expect(await read).toBe('{"distinct_id":"recovered"}')
    expect(fs.files['doc/.posthog-rn.json']).toBe('{"distinct_id":"recovered"}')
  })

  it('removes a temporary file left beside a complete store', async () => {
    const storage = buildOptimisticAsyncStorage()!
    fs.files['doc/.posthog-rn-logs.json'] = '{"logs":[]}'
    fs.files['doc/.posthog-rn-logs.json.tmp'] = '{"lo'

    expect(await storage.getItem('.posthog-rn-logs.json')).toBe('{"logs":[]}')
    expect(fs.files).toEqual({ 'doc/.posthog-rn-logs.json': '{"logs":[]}' })
  })

  it('reads nothing for a store never written', async () => {
    expect(await buildOptimisticAsyncStorage()!.getItem('.posthog-rn.json')).toBeNull()
  })
})
