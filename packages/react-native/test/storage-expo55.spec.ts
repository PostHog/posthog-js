// Test for Expo SDK 55 where both the new File/Paths API and a working legacy subpath exist.
// The new API should always be preferred over the legacy subpath.

const {
  mockFileWrite,
  mockFileText,
  mockFileDelete,
  mockDocument,
  mockCache,
  mockAiDirectory,
  mockLegacyReadAsStringAsync,
  mockLegacyWriteAsStringAsync,
} = vi.hoisted(() => ({
  mockFileWrite: vi.fn(),
  mockFileText: vi.fn().mockResolvedValue('stored-value'),
  mockFileDelete: vi.fn(),
  mockDocument: { uri: 'file:///mock-doc-dir/' },
  mockCache: { uri: 'file:///mock-cache-dir/' },
  mockAiDirectory: {
    exists: true,
    create: vi.fn(),
    list: () => [{ name: 'a' }, { name: 'b' }],
  },
  mockLegacyReadAsStringAsync: vi.fn(),
  mockLegacyWriteAsStringAsync: vi.fn(),
}))

const { mockLegacy } = vi.hoisted(() => ({ mockLegacy: {} as Record<string, unknown> }))

// Mock expo-file-system main module (SDK 55): has new File/Paths API + deprecated legacy stubs
vi.mock('../src/optional/OptionalExpoFileSystem', () => ({
  OptionalExpoFileSystem: {
    // Deprecated legacy methods that throw at runtime
    readAsStringAsync: () => {
      throw new Error('Method readAsStringAsync imported from "expo-file-system" is deprecated')
    },
    writeAsStringAsync: () => {
      throw new Error('Method writeAsStringAsync imported from "expo-file-system" is deprecated')
    },
    documentDirectory: '/mock-doc-dir/',
    // New API
    Paths: {
      document: mockDocument,
      cache: mockCache,
    },
    Directory: vi.fn().mockImplementation(() => mockAiDirectory),
    File: vi.fn().mockImplementation((_dir: any, key: string) => ({
      text: mockFileText,
      write: mockFileWrite,
      delete: mockFileDelete,
      exists: key !== 'missing-key',
    })),
  },
}))

// Mock expo-file-system/legacy subpath (SDK 55): has working legacy methods
vi.mock('../src/optional/OptionalExpoFileSystemLegacy', () => ({
  OptionalExpoFileSystemLegacy: Object.assign(mockLegacy, {
    readAsStringAsync: mockLegacyReadAsStringAsync,
    writeAsStringAsync: mockLegacyWriteAsStringAsync,
    documentDirectory: '/mock-legacy-doc-dir/',
    cacheDirectory: '/mock-legacy-cache-dir/',
  }),
}))

vi.mock('../src/optional/OptionalAsyncStorage', () => ({
  OptionalAsyncStorage: undefined,
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}))

import { buildAiEventStorage, buildOptimisticAsyncStorage } from '../src/native-deps'
import { OptionalExpoFileSystem } from '../src/optional/OptionalExpoFileSystem'

describe('Expo SDK 55 - prefers new File API over working legacy subpath', () => {
  vi.useRealTimers()

  beforeEach(() => {
    vi.clearAllMocks()
    mockFileText.mockResolvedValue('stored-value')
  })

  it('should use new File/Paths API even when legacy subpath is available', () => {
    const storage = buildOptimisticAsyncStorage()
    expect(storage).toBeDefined()

    // Verify it uses new API
    storage!.setItem('test-key', 'test-value')
    expect((OptionalExpoFileSystem as any).File).toHaveBeenCalledWith(mockDocument, 'test-key')
    expect(mockFileWrite).toHaveBeenCalledWith('test-value')

    // Legacy methods should NOT be called
    expect(mockLegacyReadAsStringAsync).not.toHaveBeenCalled()
    expect(mockLegacyWriteAsStringAsync).not.toHaveBeenCalled()
  })

  it('writes AI events through the legacy subpath, which runs off the JS thread', async () => {
    await buildAiEventStorage('tok')!.setItem('ai-key', 'ai-value')

    expect(mockLegacyWriteAsStringAsync).toHaveBeenCalledWith(
      '/mock-legacy-cache-dir/posthog-ai/tok/ai-key',
      'ai-value'
    )
    expect(mockFileWrite).not.toHaveBeenCalled()
  })

  it('should read using new File API, not legacy', async () => {
    const storage = buildOptimisticAsyncStorage()!

    const result = await storage.getItem('test-key')
    expect(result).toBe('stored-value')
    expect((OptionalExpoFileSystem as any).File).toHaveBeenCalledWith(mockDocument, 'test-key')
    expect(mockLegacyReadAsStringAsync).not.toHaveBeenCalled()
  })

  describe('without the legacy subpath', () => {
    let legacyWrite: unknown
    beforeEach(() => {
      legacyWrite = mockLegacy.writeAsStringAsync
      mockLegacy.writeAsStringAsync = undefined
    })
    afterEach(() => {
      mockLegacy.writeAsStringAsync = legacyWrite
    })

    it("stores AI events in the project's folder in the cache directory, which is not backed up", async () => {
      await buildAiEventStorage('tok')!.setItem('ai-key', 'ai-value')

      expect((OptionalExpoFileSystem as any).Directory).toHaveBeenCalledWith(mockCache, 'posthog-ai/tok')
      expect((OptionalExpoFileSystem as any).File).toHaveBeenCalledWith(mockAiDirectory, 'ai-key')
      expect(mockAiDirectory.create).not.toHaveBeenCalled()
      expect(mockLegacyWriteAsStringAsync).not.toHaveBeenCalled()
    })

    it('creates the AI folder before a write when it is missing, and lists it as empty until then', async () => {
      const storage = buildAiEventStorage('tok')!
      mockAiDirectory.exists = false
      try {
        expect(await storage.keys()).toEqual([])
        await storage.setItem('ai-key', 'ai-value')
        expect(mockAiDirectory.create).toHaveBeenCalledWith({ intermediates: true, idempotent: true })
        expect(mockFileWrite).toHaveBeenCalledWith('ai-value')
      } finally {
        mockAiDirectory.exists = true
      }
    })

    it('fails the write when the AI folder cannot be created', async () => {
      const storage = buildAiEventStorage('tok')!
      mockAiDirectory.exists = false
      mockAiDirectory.create.mockImplementationOnce(() => {
        throw new Error('no space')
      })
      try {
        await expect(storage.setItem('ai-key', 'ai-value')).rejects.toThrow('no space')
        expect(mockFileWrite).not.toHaveBeenCalled()
      } finally {
        mockAiDirectory.exists = true
      }
    })

    it('deletes AI event files that exist and lists the AI folder', async () => {
      const storage = buildAiEventStorage('tok')!
      await storage.removeItem('ai-key')
      await storage.removeItem('missing-key')

      expect(mockFileDelete).toHaveBeenCalledTimes(1)
      expect((OptionalExpoFileSystem as any).File).toHaveBeenCalledWith(mockAiDirectory, 'ai-key')
      expect(await storage.keys()).toEqual(['a', 'b'])
    })

    it('has no AI event storage, and does not throw, when reading the cache directory throws', () => {
      const paths = (OptionalExpoFileSystem as any).Paths
      Object.defineProperty(paths, 'cache', {
        configurable: true,
        get: () => {
          throw new Error('native module missing')
        },
      })
      try {
        expect(buildAiEventStorage('tok')).toBeUndefined()
      } finally {
        Object.defineProperty(paths, 'cache', { configurable: true, writable: true, value: mockCache })
      }
    })
  })
})
