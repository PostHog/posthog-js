import { serializeV1Event } from '@posthog/core/capture-v1'
import { CaptureAiLane, type CaptureAiEventFiles } from '../src/capture-ai-lane'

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
        limitLoaded: async () => {},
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
      {
        flushAt: 100,
        maxBatchSize: 100,
        flushIntervalMs: 0,
        maxQueueSize: 1,
        maxEventBytes: () => maxEventBytes,
        limitLoaded: async () => {},
      },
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

  describe('a stored event stripped to fit a lower limit', () => {
    const stored = serializeV1Event({
      event: '$ai_generation',
      distinct_id: 'user',
      uuid: '019a0000-0000-7000-8000-000000000003',
      timestamp: '2026-01-01T00:00:00.000Z',
      properties: { $ai_input: 'x'.repeat(5000) },
    })
    const storedFile = `019a0000-0000-7000-8000-00000000000b_${stored.bytes}_${stored.propertiesBytes}_${stored.uuid}.event`

    // Keeps every batch for a later attempt, so the stripped event stays queued.
    const keepingSender =
      (sent: string[] = []) =>
      () =>
        ({
          send: async (batch: { uuid: string }[], options: any) => {
            sent.push(...batch.map((event) => event.uuid))
            options.onDeferred({ reason: 'HTTP 503', tooLarge: false, request: {} })
            return batch
          },
        }) as any

    const newLane = (storage: CaptureAiEventFiles['storage'], projectToken: string, sent?: string[]): CaptureAiLane =>
      new CaptureAiLane(
        { storage, suffix: '.event', projectToken },
        {
          flushAt: 100,
          maxBatchSize: 100,
          flushIntervalMs: 0,
          maxQueueSize: 100,
          maxEventBytes: () => 1000,
          limitLoaded: async () => {},
        },
        keepingSender(sent),
        { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() } as any,
        () => {}
      )

    it('is flushed only once its old file is deleted', async () => {
      const files: Record<string, string> = { [storedFile]: stored.json }
      let releaseRemoves!: () => void
      const removes = new Promise<void>((resolve) => (releaseRemoves = resolve))
      const lane = newLane(
        {
          getItem: async (key) => files[key] ?? null,
          setItem: async (key, value) => {
            await new Promise((resolve) => setTimeout(resolve, 5))
            files[key] = value
          },
          removeItem: async (key) => {
            await removes
            delete files[key]
          },
          keys: async () => Object.keys(files),
        },
        'stripped-flush-token'
      )

      let flushed = false
      const flushing = lane.flush().then(() => {
        flushed = true
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(flushed).toBe(false)

      releaseRemoves()
      await flushing
      lane.stop()
      expect(Object.keys(files)).toHaveLength(1)
      expect(Object.keys(files)).not.toContain(storedFile)
    })

    it('is restored by a later lane after the lane stops while its stripped copy fails to write', async () => {
      const files: Record<string, string> = { [storedFile]: stored.json }
      let failWrite!: () => void
      const writeFails = new Promise<void>((resolve) => (failWrite = resolve))
      const storage: CaptureAiEventFiles['storage'] = {
        getItem: async (key) => files[key] ?? null,
        setItem: async () => {
          await writeFails
          throw new Error('cannot write file')
        },
        removeItem: async (key) => {
          delete files[key]
        },
        keys: async () => Object.keys(files),
      }
      const stopped = newLane(storage, 'stopped-rewrite-token')
      const flushing = stopped.flush()
      await new Promise((resolve) => setTimeout(resolve, 10))
      stopped.stop()
      failWrite()
      await flushing
      await stopped.waitForPersist()

      const sent: string[] = []
      const next = newLane(storage, 'stopped-rewrite-token', sent)
      await next.flush()
      next.stop()

      expect(sent).toEqual([stored.uuid])
    })

    it('stays held by a later lane that restored it while the stopped lane deleted its failed stripped copy', async () => {
      const files: Record<string, string> = { [storedFile]: stored.json }
      let removeStarted!: () => void
      const removing = new Promise<void>((resolve) => (removeStarted = resolve))
      let releaseRemoves!: () => void
      const removes = new Promise<void>((resolve) => (releaseRemoves = resolve))
      const storage: CaptureAiEventFiles['storage'] = {
        getItem: async (key) => files[key] ?? null,
        setItem: async () => {
          throw new Error('cannot write file')
        },
        removeItem: async (key) => {
          removeStarted()
          await removes
          delete files[key]
        },
        keys: async () => Object.keys(files),
      }
      const stopped = newLane(storage, 'rollback-hold-token')
      const flushing = stopped.flush()
      await removing
      stopped.stop()
      const holding = newLane(storage, 'rollback-hold-token')
      await holding.waitForPersist()
      releaseRemoves()
      await flushing
      await stopped.waitForPersist()

      const sent: string[] = []
      const next = newLane(storage, 'rollback-hold-token', sent)
      await next.flush()
      next.stop()
      holding.stop()

      expect(sent).toEqual([])
    })
  })

  it('does not recreate a stored file a later lane delivered and deleted after the lane stopped rewriting it', async () => {
    // Stripping this much content adds back as many bytes as it removes, so the stripped copy's file has the same name.
    const sameSize = serializeV1Event({
      event: '$ai_generation',
      distinct_id: 'user',
      uuid: '019a0000-0000-7000-8000-000000000004',
      timestamp: '2026-01-01T00:00:00.000Z',
      properties: { $ai_input: 'a'.repeat(70), pad: 'b'.repeat(1000) },
    })
    const sameSizeFile = `019a0000-0000-7000-8000-00000000000c_${sameSize.bytes}_${sameSize.propertiesBytes}_${sameSize.uuid}.event`
    const files: Record<string, string> = { [sameSizeFile]: sameSize.json }
    let releaseWrites!: () => void
    const writes = new Promise<void>((resolve) => (releaseWrites = resolve))
    const storage: CaptureAiEventFiles['storage'] = {
      getItem: async (key) => files[key] ?? null,
      setItem: async (key, value) => {
        await writes
        files[key] = value
      },
      removeItem: async (key) => {
        delete files[key]
      },
      keys: async () => Object.keys(files),
    }
    const newLane = (sender: () => any): CaptureAiLane =>
      new CaptureAiLane(
        { storage, suffix: '.event', projectToken: 'same-name-rewrite-token' },
        {
          flushAt: 100,
          maxBatchSize: 1,
          flushIntervalMs: 0,
          maxQueueSize: 100,
          maxEventBytes: () => 12_000_000,
          limitLoaded: async () => {},
        },
        sender,
        { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() } as any,
        () => {}
      )
    const stopped = newLane(() => ({
      send: async (batch: unknown[], options: any) => {
        options.stripAiContent(batch[0])
        options.onDeferred({ reason: 'HTTP 503', tooLarge: false, request: {} })
        return batch
      },
    }))
    await stopped.waitForPersist()
    // Its file write waits on `writes`, holding back the stripped copy's write queued after it.
    stopped.enqueue({
      event: '$ai_span',
      distinct_id: 'user',
      uuid: '019a0000-0000-7000-8000-000000000005',
      timestamp: '2026-01-01T00:00:00.000Z',
      properties: {},
    })
    const flushing = stopped.flush()
    await new Promise((resolve) => setTimeout(resolve, 10))
    stopped.stop()

    const delivering = newLane(() => ({ send: async () => [] }))
    await delivering.flush()
    delivering.stop()
    expect(Object.keys(files)).not.toContain(sameSizeFile)

    releaseWrites()
    await flushing
    await stopped.waitForPersist()

    expect(Object.keys(files)).not.toContain(sameSizeFile)
  })
})
