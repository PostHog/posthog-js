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
    write(path: string, content: string): void {
      if (this.cutNextWriteAt !== undefined) {
        this.files[path] = content.slice(0, this.cutNextWriteAt)
        this.cutNextWriteAt = undefined
        throw new Error('killed mid-write')
      }
      this.files[path] = content
    },
    move(from: string, to: string): void {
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
    async text(): Promise<string> {
      if (!(this.path in fs.files)) {
        throw new Error('missing file')
      }
      return fs.files[this.path]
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
      fs.move(this.path, destination.path)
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
                readAsStringAsync: async (uri: string) => {
                  if (!(uri in fs.files)) {
                    throw new Error('missing file')
                  }
                  return fs.files[uri]
                },
                writeAsStringAsync: async (uri: string, content: string) => fs.write(uri, content),
                deleteAsync: async (uri: string) => {
                  delete fs.files[uri]
                },
                moveAsync: async ({ from, to }: { from: string; to: string }) => {
                  if (to in fs.files) {
                    throw new Error('destination exists')
                  }
                  fs.move(from, to)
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

  it('reads nothing for a store never written', async () => {
    expect(await buildOptimisticAsyncStorage()!.getItem('.posthog-rn.json')).toBeNull()
  })
})
