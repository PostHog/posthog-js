import { serializeV1Event } from '@posthog/core/capture-v1'
import { CaptureAiLane } from '../src/capture-ai-lane'

describe('CaptureAiLane', () => {
  beforeAll(() => {
    vi.useRealTimers()
  })

  afterAll(() => {
    vi.useFakeTimers()
  })

  it('stores an AI event captured while stored events load before waitForPersist resolves', async () => {
    let listed!: () => void
    const listing = new Promise<void>((resolve) => (listed = resolve))
    const files: Record<string, string> = {}
    const eventFiles = {
      storage: {
        getItem: async (key: string) => files[key] ?? null,
        setItem: async (key: string, value: string) => {
          files[key] = value
        },
        removeItem: async (key: string) => {
          delete files[key]
        },
        keys: async () => {
          await listing
          return Object.keys(files)
        },
      },
      suffix: '.event',
      projectToken: 'test-token',
    }
    const lane = new CaptureAiLane(
      eventFiles,
      {
        flushAt: 100,
        maxBatchSize: 100,
        flushIntervalMs: 0,
        maxQueueSize: 100,
        maxEventBytes: () => 12_000_000,
      },
      () => ({ send: async (batch: unknown[]) => batch }) as any,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() } as any,
      () => {}
    )

    const uuid = lane.enqueue({
      event: '$ai_generation',
      distinct_id: 'user',
      uuid: '019a0000-0000-7000-8000-000000000000',
      timestamp: new Date().toISOString(),
      properties: {},
    })
    let persisted = false
    const wait = lane.waitForPersist().then(() => {
      persisted = true
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(persisted).toBe(false)
    expect(files).toEqual({})

    listed()
    await wait

    const [file] = Object.keys(files)
    expect(file.endsWith(`_${uuid}.event`)).toBe(true)
    expect(JSON.parse(files[file]).uuid).toBe(uuid)
  })

  it('reports a stored event evicted while its batch is read once, though it is over the limit', async () => {
    let releaseReads!: () => void
    const reads = new Promise<void>((resolve) => (releaseReads = resolve))
    // Holds file writes and deletes, so the evicted event's file is still there when its read returns.
    let releaseWrites!: () => void
    const writes = new Promise<void>((resolve) => (releaseWrites = resolve))
    const stored = serializeV1Event({
      event: '$ai_generation',
      distinct_id: 'user',
      uuid: '019a0000-0000-7000-8000-000000000001',
      timestamp: '2026-01-01T00:00:00.000Z',
      properties: { blob: 'x'.repeat(5000) },
    })
    const files: Record<string, string> = {
      [`019a0000-0000-7000-8000-00000000000a_${stored.bytes}_${stored.propertiesBytes}_${stored.uuid}.event`]:
        stored.json,
    }
    let maxEventBytes = 1_000_000
    const drops: unknown[] = []
    const lane = new CaptureAiLane(
      {
        storage: {
          getItem: async (key: string) => {
            await reads
            return files[key] ?? null
          },
          setItem: async (key: string, value: string) => {
            await writes
            files[key] = value
          },
          removeItem: async (key: string) => {
            await writes
            delete files[key]
          },
          keys: async () => Object.keys(files),
        },
        suffix: '.event',
        projectToken: 'test-token',
      },
      { flushAt: 100, maxBatchSize: 100, flushIntervalMs: 0, maxQueueSize: 1, maxEventBytes: () => maxEventBytes },
      () => ({ send: async () => [] }) as any,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() } as any,
      (dropped) => drops.push(...dropped)
    )

    const flushing = lane.flush()
    await new Promise((resolve) => setTimeout(resolve, 10))
    maxEventBytes = 1000
    lane.enqueue({
      event: '$ai_span',
      distinct_id: 'user',
      uuid: '019a0000-0000-7000-8000-000000000002',
      timestamp: '2026-01-01T00:00:00.000Z',
      properties: {},
    })
    releaseReads()
    await new Promise((resolve) => setTimeout(resolve, 10))
    releaseWrites()
    await flushing

    expect(drops.filter((drop: any) => drop.uuid === stored.uuid)).toEqual([
      { uuid: stored.uuid, details: 'queue full' },
    ])
  })
})
