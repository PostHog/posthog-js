import { CAPTURE_AI_DEFAULT_MAX_EVENT_BYTES, CaptureAiLane } from '../src/capture-ai-lane'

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
        maxEventBytes: CAPTURE_AI_DEFAULT_MAX_EVENT_BYTES,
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
})
