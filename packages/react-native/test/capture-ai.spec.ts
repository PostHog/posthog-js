// The default storage on iOS and Android: Expo's file system, backed here by `expoFiles.files`, keyed by directory + name.
const { expoFiles } = vi.hoisted(() => ({
  expoFiles: {
    files: {} as Record<string, string>,
    readDelayMs: 0,
    // Extra delay for files outside the cache directory, such as the events storage.
    stateReadDelayMs: 0,
    failingReads: new Set<string>(),
    failingWrites: false,
    // Folders created; a folder holding a file also exists. A file written outside one fails, as on a device.
    directories: new Set<string>(['', 'cache/']),
    failingDirectoryCreates: 0,
    failingLists: false,
    hasDirectory(uri: string): boolean {
      return this.directories.has(uri) || Object.keys(this.files).some((path) => path.startsWith(uri))
    },
    read: vi.fn(),
    write: vi.fn(),
    remove: vi.fn(),
  },
}))

vi.mock('../src/optional/OptionalExpoFileSystem', () => ({
  OptionalExpoFileSystem: {
    Paths: {
      document: { uri: '' },
      cache: {
        uri: 'cache/',
        list: () =>
          Object.keys(expoFiles.files)
            .filter((path) => path.startsWith('cache/'))
            .map((path) => ({ name: path.slice('cache/'.length) })),
      },
    },
    Directory: class {
      readonly uri: string
      constructor(parent: { uri: string }, name: string) {
        this.uri = `${parent.uri}${name}/`
      }
      get exists(): boolean {
        return expoFiles.hasDirectory(this.uri)
      }
      create(): void {
        if (expoFiles.failingDirectoryCreates > 0) {
          expoFiles.failingDirectoryCreates--
          throw new Error('cannot create directory')
        }
        expoFiles.directories.add(this.uri)
      }
      list(): { name: string }[] {
        if (expoFiles.failingLists) {
          throw new Error('cannot list directory')
        }
        return Object.keys(expoFiles.files)
          .filter((path) => path.startsWith(this.uri) && !path.slice(this.uri.length).includes('/'))
          .map((path) => ({ name: path.slice(this.uri.length) }))
      }
    },
    File: class {
      private readonly path: string
      constructor(directory: { uri: string }, name: string) {
        this.path = directory.uri + name
      }
      async text(): Promise<string> {
        const delayMs = expoFiles.readDelayMs + (this.path.startsWith('cache/') ? 0 : expoFiles.stateReadDelayMs)
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
        expoFiles.read(this.path)
        const content = expoFiles.files[this.path]
        if (content === undefined || expoFiles.failingReads.has(this.path)) {
          throw new Error('missing file')
        }
        return content
      }
      async write(content: string): Promise<void> {
        if (expoFiles.failingWrites) {
          throw new Error('cannot write file')
        }
        if (!expoFiles.hasDirectory(this.path.slice(0, this.path.lastIndexOf('/') + 1))) {
          throw new Error('missing directory')
        }
        expoFiles.write(this.path, content)
        expoFiles.files[this.path] = content
      }
      get exists(): boolean {
        return this.path in expoFiles.files
      }
      delete(): void {
        expoFiles.remove(this.path)
        delete expoFiles.files[this.path]
      }
      async move(destination: { path: string }): Promise<void> {
        expoFiles.files[destination.path] = expoFiles.files[this.path]
        delete expoFiles.files[this.path]
      }
    },
  },
}))
vi.mock('../src/optional/OptionalExpoFileSystemLegacy', () => ({ OptionalExpoFileSystemLegacy: undefined }))
vi.mock('../src/optional/OptionalAsyncStorage', () => ({ OptionalAsyncStorage: undefined }))

import { PostHog, PostHogCustomStorage, PostHogOptions } from '../src'

const AI_DIR = 'cache/posthog-ai/test-token/'
const aiFile = (file: string): string => `${AI_DIR}${file}.event`
const isAiEventFile = (path: string): boolean => path.startsWith(AI_DIR) && path.endsWith('.event')
/** The AI event files deleted so far. */
const aiFileRemovals = (): string[] => expoFiles.remove.mock.calls.map(([key]) => key).filter(isAiEventFile)
/** The AI event files written so far, in the order their writes started. */
const aiFileWrites = (): string[] => expoFiles.write.mock.calls.map(([key]) => key).filter(isAiEventFile)
/** The AI event files on disk, in the order the events were queued. */
const storedFiles = (): string[] => Object.keys(expoFiles.files).filter(isAiEventFile).sort()

type CaptureRequest = {
  path: string
  headers: Record<string, string>
  body: { batch: { event: string; uuid: string; properties?: Record<string, unknown> }[] }
}

const AI_PATH = '/i/v1/ai/events'
const ANALYTICS_PATH = '/i/v1/analytics/events'

describe('React Native captureAi', () => {
  const originalFetch = (globalThis as any).window.fetch
  let requests: CaptureRequest[]
  type CaptureResponse = { status: number; body?: unknown; headers?: Record<string, string> }
  let respond: (request: CaptureRequest) => CaptureResponse | Promise<CaptureResponse>
  let posthog: PostHog | undefined
  let cache: Record<string, string>

  beforeAll(() => {
    vi.useRealTimers()
  })

  afterAll(() => {
    ;(globalThis as any).window.fetch = originalFetch
    vi.useFakeTimers()
  })

  beforeEach(() => {
    requests = []
    cache = expoFiles.files = {}
    expoFiles.readDelayMs = 0
    expoFiles.stateReadDelayMs = 0
    expoFiles.failingReads.clear()
    expoFiles.failingWrites = false
    expoFiles.directories = new Set(['', 'cache/'])
    expoFiles.failingDirectoryCreates = 0
    expoFiles.failingLists = false
    expoFiles.read.mockClear()
    expoFiles.write.mockClear()
    expoFiles.remove.mockClear()
    respond = () => ({ status: 200, body: { results: {} } })
    ;(globalThis as any).window.fetch = vi.fn(async (url: string, options: any) => {
      const path = new URL(String(url)).pathname
      if (path !== AI_PATH && path !== ANALYTICS_PATH) {
        return { status: 200, json: async () => ({}), text: async () => '{}' }
      }
      const request = { path, headers: options.headers, body: JSON.parse(options.body) }
      requests.push(request)
      const { status, body, headers } = await respond(request)
      return {
        status,
        headers: { get: (name: string) => headers?.[name.toLowerCase()] ?? null },
        json: async () => body,
        text: async () => JSON.stringify(body ?? {}),
      }
    })
  })

  afterEach(async () => {
    respond = () => ({ status: 200, body: { results: {} } })
    await posthog?.shutdown()
    posthog = undefined
  })

  const newPostHog = async (options: PostHogOptions = {}): Promise<PostHog> => {
    posthog = new PostHog('test-token', {
      flushInterval: 0,
      preloadFeatureFlags: false,
      captureAppLifecycleEvents: false,
      captureAiCompression: 'none',
      disableCompression: true,
      ...options,
    })
    await posthog.ready()
    return posthog
  }

  const sent = (path: string): string[][] =>
    requests.filter((request) => request.path === path).map((request) => request.body.batch.map((event) => event.event))

  it('sends captureAi events to the AI endpoint and returns their uuid', async () => {
    const client = await newPostHog()

    const uuid = client.captureAi('$ai_generation', { $ai_model: 'gpt-4o' })
    await client.flush()

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
    expect(sent(ANALYTICS_PATH)).toEqual([])
    const [event] = requests[0].body.batch
    expect(event.uuid).toBe(uuid)
    expect(event.properties).toMatchObject({ $ai_model: 'gpt-4o' })
    expect(requests[0].headers.Authorization).toBe('Bearer test-token')
  })

  it('sends trace feedback to the AI endpoint', async () => {
    const client = await newPostHog()

    client.captureTraceFeedback(42, 'great answer')
    await client.flush()

    expect(sent(AI_PATH)).toEqual([['$ai_feedback']])
    expect(sent(ANALYTICS_PATH)).toEqual([])
    expect(requests[0].body.batch[0].properties).toMatchObject({
      $ai_trace_id: '42',
      $ai_feedback_text: 'great answer',
    })
  })

  it('sends trace metrics to the AI endpoint', async () => {
    const client = await newPostHog()

    client.captureTraceMetric('trace-1', 'latency', 1.5)
    await client.flush()

    expect(sent(AI_PATH)).toEqual([['$ai_metric']])
    expect(sent(ANALYTICS_PATH)).toEqual([])
    expect(requests[0].body.batch[0].properties).toMatchObject({
      $ai_trace_id: 'trace-1',
      $ai_metric_name: 'latency',
      $ai_metric_value: '1.5',
    })
  })

  it('keeps $ai_ events captured with capture() on the analytics endpoint', async () => {
    const client = await newPostHog()

    client.capture('$ai_generation')
    await client.flush()

    expect(sent(ANALYTICS_PATH)).toEqual([['$ai_generation']])
    expect(sent(AI_PATH)).toEqual([])
  })

  it('sends a non-AI event given to captureAi to the AI endpoint and reports the misroute', async () => {
    const client = await newPostHog()
    const errors: unknown[] = []
    client.on('error', (error) => errors.push(error))
    respond = (request) => ({
      status: 200,
      body: { results: { [request.body.batch[0].uuid]: { result: 'drop', details: 'misrouted_event' } } },
    })

    const uuid = client.captureAi('button_clicked')
    await client.flush()

    expect(sent(AI_PATH)).toEqual([['button_clicked']])
    expect(errors).toEqual([expect.objectContaining({ drops: [{ uuid, details: 'misrouted_event' }] })])
  })

  it('drops an event over captureAiMaxEventBytes with a log that names only the event and its size', async () => {
    const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    const client = await newPostHog({ captureAiMaxEventBytes: 2000 })
    client.debug(true)

    try {
      expect(client.captureAi('$ai_generation', { prompt: `SECRET-MARKER ${'x'.repeat(100_000)}` })).toBeUndefined()
      expect(client.captureAi('$ai_span', { name: 'small' })).toEqual(expect.any(String))
      await client.flush()

      const output = logs.flatMap((spy) => spy.mock.calls.map((args) => args.join(' '))).join('\n')
      expect(output).toMatch(
        /Dropping AI event "\$ai_generation": its \d+ bytes of properties are over the 2000-byte limit/
      )
      expect(output).not.toContain('SECRET-MARKER')
      expect(sent(AI_PATH)).toEqual([['$ai_span']])
    } finally {
      await client.shutdown()
      posthog = undefined
      logs.forEach((spy) => spy.mockRestore())
    }
  })

  it('sends an event over captureAiMaxEventBytes without its AI content, logging only its name and sizes', async () => {
    const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    const client = await newPostHog({ captureAiMaxEventBytes: 2000 })
    client.debug(true)
    const errors: any[] = []
    client.on('error', (error) => errors.push(error))

    try {
      const uuid = client.captureAi('$ai_generation', {
        $ai_input: [{ role: 'user', content: `SECRET-MARKER ${'x'.repeat(100_000)}` }],
        $ai_output_choices: [{ role: 'assistant', content: 'reply' }],
        $ai_model: 'gpt',
        $ai_content_removal_reason: 'custom',
        $ai_event_bytes_before_removal: 1,
      })
      await client.flush()

      expect(uuid).toEqual(expect.any(String))
      const [event] = requests.filter((request) => request.path === AI_PATH).flatMap((request) => request.body.batch)
      expect(event.uuid).toBe(uuid)
      expect(event.properties).not.toHaveProperty('$ai_input')
      expect(event.properties).not.toHaveProperty('$ai_output_choices')
      expect(event.properties.$ai_model).toBe('gpt')
      expect(event.properties.$ai_content_removal_reason).toBe('event_too_large')
      expect(event.properties.$ai_event_bytes_before_removal).toBeGreaterThan(100_000)
      expect(errors).toEqual([])
      const output = logs.flatMap((spy) => spy.mock.calls.map((args) => args.join(' '))).join('\n')
      expect(output).toMatch(
        /Removed the content of AI event "\$ai_generation": its \d+ bytes of properties are now \d+ bytes/
      )
      expect(output).not.toContain('SECRET-MARKER')
    } finally {
      await client.shutdown()
      posthog = undefined
      logs.forEach((spy) => spy.mockRestore())
    }
  })

  it('drops an event still over captureAiMaxEventBytes once its AI content is removed', async () => {
    const client = await newPostHog({ captureAiMaxEventBytes: 2000 })
    vi.spyOn((client as any)._logger, 'warn').mockImplementation(() => {})
    const errors: any[] = []
    client.on('error', (error) => errors.push(error))

    expect(client.captureAi('$ai_generation', { $ai_input: 'small', blob: 'x'.repeat(100_000) })).toBeUndefined()
    await client.flush()

    expect(sent(AI_PATH)).toEqual([])
    expect(errors.map((error) => error.drops)).toEqual([[{ uuid: expect.any(String), details: 'event too large' }]])
  })

  it('reports AI events dropped before sending on posthog.on("error")', async () => {
    const client = await newPostHog({ captureAiMaxEventBytes: 2000, captureAiMaxQueueSize: 1, flushAt: 10 })
    vi.spyOn((client as any)._logger, 'warn').mockImplementation(() => {})
    const errors: any[] = []
    client.on('error', (error) => errors.push(error))

    expect(client.captureAi('$ai_generation', { blob: 'x'.repeat(100_000) })).toBeUndefined()
    const first = client.captureAi('$ai_span', { name: 'first' })
    client.captureAi('$ai_span', { name: 'second' })

    expect(errors.map((error) => error.drops)).toEqual([
      [{ uuid: expect.any(String), details: 'event too large' }],
      [{ uuid: first, details: 'queue full' }],
    ])
    expect(errors[0].endpoint).toBe('/i/v1/ai/events')
  })

  it('keeps captureAi() from throwing when an error listener throws', async () => {
    const client = await newPostHog({ captureAiMaxEventBytes: 2000 })
    vi.spyOn((client as any)._logger, 'warn').mockImplementation(() => {})
    vi.spyOn((client as any)._logger, 'error').mockImplementation(() => {})
    client.on('error', () => {
      throw new Error('listener failed')
    })

    expect(() => client.captureAi('$ai_generation', { blob: 'x'.repeat(100_000) })).not.toThrow()
  })

  it('starts a new AI request before a batch would pass 5 MiB of event bytes', async () => {
    const client = await newPostHog()
    const twoMiB = 'x'.repeat(2 * 1024 * 1024)

    client.captureAi('$ai_generation', { blob: twoMiB, index: 0 })
    client.captureAi('$ai_generation', { blob: twoMiB, index: 1 })
    client.captureAi('$ai_generation', { blob: twoMiB, index: 2 })
    await client.flush()

    expect(requests.map((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([[0, 1], [2]])
  })

  it('keeps the newest events when the AI queue is over captureAiMaxQueueSize', async () => {
    const client = await newPostHog({ captureAiMaxQueueSize: 2, flushAt: 10 })

    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })
    client.captureAi('$ai_generation', { index: 2 })
    await client.flush()

    expect(requests.map((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([[1, 2]])
  })

  it('does not hold analytics events behind a stuck AI request', async () => {
    let releaseAi: () => void = () => {}
    respond = (request) =>
      request.path === AI_PATH
        ? new Promise((resolve) => {
            releaseAi = () => resolve({ status: 200, body: { results: {} } })
          })
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 1 })

    client.captureAi('$ai_generation')
    client.capture('button_clicked')

    await vi.waitFor(() => expect(sent(ANALYTICS_PATH)).toEqual([['button_clicked']]), { timeout: 2000 })
    releaseAi()
    await client.flush()
    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('does not report an analytics shutdown timeout because of a stuck AI request', async () => {
    const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    respond = (request) => (request.path === AI_PATH ? new Promise(() => {}) : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })

    try {
      client.captureAi('$ai_generation')
      client.capture('button_clicked')
      await client.shutdown(300)

      const output = logs.flatMap((spy) => spy.mock.calls.map((args) => args.join(' '))).join('\n')
      expect(output).not.toContain('Timeout while shutting down')
      expect(sent(ANALYTICS_PATH)).toEqual([['button_clicked']])
      expect(sent(AI_PATH)).toEqual([['$ai_generation']])
    } finally {
      posthog = undefined
      logs.forEach((spy) => spy.mockRestore())
    }
  })

  it('keeps AI events after a retryable status without failing flush() or shutdown()', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog()

    client.captureAi('$ai_generation')
    client.capture('button_clicked')
    await expect(client.flush()).resolves.toBeUndefined()
    await expect(client.shutdown()).resolves.toBeUndefined()
    const requestsAtShutdown = requests.length

    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(requests.length).toBe(requestsAtShutdown)
    expect(sent(ANALYTICS_PATH)).toEqual([['button_clicked']])
    posthog = undefined

    // The kept event is sent by the next launch.
    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()
    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('sends AI events once the queue is full when captureAiMaxQueueSize is below flushAt', async () => {
    const client = await newPostHog({ flushAt: 20, captureAiMaxQueueSize: 2 })

    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })

    await vi.waitFor(() => expect(sent(AI_PATH)).toEqual([['$ai_generation', '$ai_generation']]))
  })

  it('names each kept AI event file by a UUIDv7, the event sizes and its uuid', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog()
    const uuid = client.captureAi('$ai_generation')
    await client.flush()
    await client.shutdown()
    posthog = undefined

    const [file] = storedFiles()
    const json = cache[file]
    const [id, bytes, propertiesBytes, named] = file.slice(AI_DIR.length, -'.event'.length).split('_')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(Number(bytes)).toBe(Buffer.byteLength(json))
    expect(Number(propertiesBytes)).toBe(Buffer.byteLength(JSON.stringify(JSON.parse(json).properties)))
    expect(named).toBe(uuid)
    expect(JSON.parse(json).uuid).toBe(uuid)
  })

  it('writes each AI event to its own file once and deletes the file once it is sent', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })
    await client.flush()
    endResendWait(client)
    await client.flush()
    const written = aiFileWrites()

    expect(written).toHaveLength(2)
    expect(new Set(written).size).toBe(2)
    expect(aiFileRemovals()).toEqual([])

    respond = () => ({ status: 200, body: { results: {} } })
    endResendWait(client)
    await client.flush()

    expect(aiFileWrites()).toEqual(written)
    expect(aiFileRemovals()).toEqual(written)
    expect(storedFiles()).toEqual([])
  })

  it('keeps stored AI event files when their folder cannot be listed at launch', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    earlier.captureAi('$ai_generation', { index: 1 })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined

    expoFiles.failingLists = true
    const unreadable = await newPostHog({ flushAt: 10 })
    await (unreadable as any)._aiLane.waitForPersist()
    await unreadable.shutdown()
    posthog = undefined
    expect(aiFileRemovals()).toEqual([])

    expoFiles.failingLists = false
    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()
    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([0, 1])
  })

  it('keeps an AI event whose file was written when the app was killed before the queue was stored', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    await (earlier as any)._aiLane.waitForPersist()
    const before = { ...cache }
    earlier.captureAi('$ai_generation', { index: 1 })
    await (earlier as any)._aiLane.waitForPersist()
    // Killed with event 1's file written but nothing else stored yet.
    const [, second] = aiFileWrites()
    cache = expoFiles.files = { ...before, [second]: cache[second] }
    ;(earlier as any)._aiLane.stop()
    posthog = undefined

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()

    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([0, 1])
  })

  it('stores AI events in a folder of their own per project', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    await (client as any)._aiLane.waitForPersist()

    expect(
      Object.keys(cache)
        .filter((path) => path.startsWith('cache/posthog-ai/'))
        .sort()
    ).toEqual(aiFileWrites())
    expect(aiFileWrites()).toHaveLength(1)
  })

  it('sends AI events from memory when their folder cannot be created, and creates it on a later write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expoFiles.failingDirectoryCreates = 1
      const client = await newPostHog({ flushAt: 10 })
      client.captureAi('$ai_generation', { index: 0 })
      await (client as any)._aiLane.waitForPersist()
      expect(Object.keys(cache).filter((path) => path.startsWith(AI_DIR))).toEqual([])

      await client.flush()
      expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([0])

      respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
      client.captureAi('$ai_generation', { index: 1 })
      await (client as any)._aiLane.waitForPersist()
      expect(storedFiles()).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('creates the folder again when it is cleared while the app runs', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    await (client as any)._aiLane.waitForPersist()
    for (const path of Object.keys(cache).filter((key) => key.startsWith(AI_DIR))) {
      delete cache[path]
    }
    expoFiles.directories.delete(AI_DIR)

    client.captureAi('$ai_generation')
    await (client as any)._aiLane.waitForPersist()
    expect(storedFiles()).toEqual([aiFileWrites()[1]])
  })

  it('leaves files in the AI folder alone that it does not name', async () => {
    const others = [
      `${AI_DIR}019a0000-0000-7000-8000-000000000007.event`,
      `${AI_DIR}event-1.event`,
      `${AI_DIR}queue.json`,
    ]
    for (const path of others) {
      cache[path] = '{}'
    }

    const client = await newPostHog()
    await client.flush()
    await (client as any)._aiLane.waitForPersist()

    expect(sent(AI_PATH)).toEqual([])
    expect(others.map((path) => cache[path])).toEqual(['{}', '{}', '{}'])
  })

  it('drops a stored AI event cut off mid-write and sends the rest', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    earlier.captureAi('$ai_generation', { index: 1 })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined
    const [first] = aiFileWrites()
    cache[first] = cache[first].slice(0, -5)

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()

    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([1])
    expect(storedFiles()).toEqual([])
  })

  it('removes an unreadable stored AI event from disk before flush() resolves', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined
    const [first] = aiFileWrites()
    cache[first] = cache[first].slice(0, -5)

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()

    expect(sent(AI_PATH)).toEqual([])
    expect(storedFiles()).toEqual([])
  })

  const queueStoredAiEvents = async (count: number): Promise<void> => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    for (let index = 0; index < count; index++) {
      earlier.captureAi('$ai_generation', { index, blob: 'x'.repeat(index * 1000) })
    }
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined
    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
  }

  it('keeps a stored AI event whose file fails to read, and sends it once a read succeeds', async () => {
    await queueStoredAiEvents(1)
    const [file] = storedFiles()
    expoFiles.failingReads.add(file)
    const next = await newPostHog()
    vi.spyOn((next as any)._logger, 'error').mockImplementation(() => {})

    await next.flush()
    expect(sent(AI_PATH)).toEqual([])
    expect(storedFiles()).toEqual([file])

    expoFiles.failingReads.clear()
    ;(next as any)._aiLane._resendAt = 0
    await next.flush()
    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
    expect(storedFiles()).toEqual([])
  })

  it('arms the resend timer for a stored AI event whose read failed while the rest of its batch sent', async () => {
    await queueStoredAiEvents(2)
    const [failing] = storedFiles()
    expoFiles.failingReads.add(failing)
    const next = await newPostHog()
    vi.spyOn((next as any)._logger, 'error').mockImplementation(() => {})

    await next.flush()

    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([1])
    expect(storedFiles()).toEqual([failing])
    expect((next as any)._aiLane._resendTimer).toBeDefined()
  })

  it('reads a failed stored AI event once per flush, even when the flush sends several batches', async () => {
    await queueStoredAiEvents(3)
    const [failing] = storedFiles()
    expoFiles.failingReads.add(failing)
    expoFiles.read.mockClear()
    const next = await newPostHog({ maxBatchSize: 2, flushAt: 1 })
    vi.spyOn((next as any)._logger, 'error').mockImplementation(() => {})

    await next.flush()

    expect(expoFiles.read.mock.calls.filter(([path]) => path === failing)).toHaveLength(1)
    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([1, 2])
    expect(storedFiles()).toEqual([failing])
  })

  it('drops a stored AI event once reading its file has failed three times', async () => {
    await queueStoredAiEvents(1)
    const [file] = storedFiles()
    expoFiles.failingReads.add(file)
    const next = await newPostHog()
    vi.spyOn((next as any)._logger, 'error').mockImplementation(() => {})
    vi.spyOn((next as any)._logger, 'warn').mockImplementation(() => {})

    for (let attempt = 0; attempt < 3; attempt++) {
      ;(next as any)._aiLane._resendAt = 0
      await next.flush()
    }
    await (next as any)._aiLane.waitForPersist()

    expect(sent(AI_PATH)).toEqual([])
    expect(storedFiles()).toEqual([])
  })

  it('strips or drops stored AI events over a captureAiMaxEventBytes lowered since they were queued', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    const noContent = earlier.captureAi('$ai_generation', { index: 1, blob: 'x'.repeat(100_000) })
    earlier.captureAi('$ai_generation', { index: 2, $ai_input: 'x'.repeat(100_000) })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined
    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const client = new PostHog('test-token', {
      flushInterval: 0,
      preloadFeatureFlags: false,
      captureAppLifecycleEvents: false,
      captureAiCompression: 'none',
      disableCompression: true,
      captureAiMaxEventBytes: 1500,
    })
    posthog = client
    vi.spyOn((client as any)._logger, 'warn').mockImplementation(() => {})
    const errors: any[] = []
    client.on('error', (error) => errors.push(error))
    await client.ready()
    await client.flush()

    const sentEvents = requests.flatMap((request) => request.body.batch)
    expect(sentEvents.map((event) => event.properties?.index)).toEqual([0, 2])
    expect(sentEvents[1].properties).not.toHaveProperty('$ai_input')
    expect(errors.flatMap((error) => error.drops ?? [])).toEqual([{ uuid: noContent, details: 'event too large' }])
    expect(storedFiles()).toEqual([])
  })

  it('sends no AI events once shutdown() times out while stored events are being read', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog({ flushAt: 10 })
    vi.spyOn((next as any)._logger, 'critical').mockImplementation(() => {})
    expoFiles.readDelayMs = 120
    await next.shutdown(30)
    posthog = undefined
    await new Promise((resolve) => setTimeout(resolve, 200))

    expect(sent(AI_PATH)).toEqual([])
    expect(storedFiles()).toHaveLength(1)
  })

  it('lets go of an evicted AI event before its file write finishes', async () => {
    const client = await newPostHog({ flushAt: 100, captureAiMaxQueueSize: 1 })
    client.captureAi('$ai_generation', { index: 0 })
    const evicted = (client as any)._aiLane._events[0]
    expect(evicted.json).toBeDefined()

    client.captureAi('$ai_generation', { index: 1 })

    expect(evicted.json).toBeUndefined()
  })

  it('reads stored AI events from their files only when sending them', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    await earlier.flush()
    endResendWait(earlier)
    await earlier.flush()
    const [first] = aiFileWrites()
    expect(expoFiles.read.mock.calls.filter(([path]) => path === first)).toHaveLength(1)
    await earlier.shutdown()
    posthog = undefined

    expoFiles.read.mockClear()
    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    expect(expoFiles.read.mock.calls.filter(([path]) => isAiEventFile(path))).toEqual([])
    await next.flush()

    expect(expoFiles.read.mock.calls.map(([path]) => path).filter(isAiEventFile)).toEqual([first])
    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('writes no file for an AI event evicted before its write starts', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 100, captureAiMaxQueueSize: 2 })
    for (let index = 0; index < 20; index++) {
      client.captureAi('$ai_generation', { index })
    }
    await (client as any)._aiLane.waitForPersist()

    expect(aiFileWrites()).toHaveLength(2)
    expect(aiFileRemovals()).toEqual([])
    expect(aiFileWrites().map((file) => JSON.parse(cache[file]).properties.index)).toEqual([18, 19])
  })

  it('leaves AI events stored by an earlier launch untouched when the SDK is disabled', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { index: 0 })
    earlier.captureAi('$ai_generation', { index: 1 })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined
    expoFiles.read.mockClear()
    expoFiles.write.mockClear()

    const errors: unknown[] = []
    const disabled = await newPostHog({ disabled: true, captureAiMaxQueueSize: 1 })
    disabled.on('error', (error) => errors.push(error))
    await new Promise((resolve) => setTimeout(resolve, 150))
    await disabled.shutdown()
    posthog = undefined

    expect(expoFiles.read.mock.calls.filter(([path]) => path.includes('-ai-'))).toEqual([])
    expect(expoFiles.write.mock.calls.filter(([path]) => path.includes('-ai-'))).toEqual([])
    expect(aiFileRemovals()).toEqual([])
    expect(errors).toEqual([])

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()
    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([0, 1])
  })

  it('never sends AI events stored for one project with another project token', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog()
    earlier.captureAi('$ai_generation')
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    posthog = new PostHog('other-token', {
      flushInterval: 0,
      preloadFeatureFlags: false,
      captureAppLifecycleEvents: false,
      captureAiCompression: 'none',
    })
    await posthog.ready()
    await posthog.flush()

    expect(sent(AI_PATH)).toEqual([])
    expect(storedFiles()).toHaveLength(1)
  })

  it('keeps every queued AI event for the next launch, including one over 5 MiB', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog({ flushAt: 10 })
    earlier.captureAi('$ai_generation', { blob: 'x'.repeat(3 * 1024 * 1024), index: 0 })
    earlier.captureAi('$ai_generation', { blob: 'x'.repeat(6 * 1024 * 1024), index: 1 })
    earlier.captureAi('$ai_generation', { index: 2 })
    await earlier.flush()
    await earlier.shutdown()
    posthog = undefined

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    const next = await newPostHog()
    await next.flush()

    expect(requests.flatMap((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([0, 1, 2])
  })

  it('keeps the AI queue in memory, out of both stores, when customStorage is set', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const custom: Record<string, string> = {}
    const customStorage: PostHogCustomStorage = {
      getItem: async (key) => custom[key] ?? null,
      setItem: async (key, value) => {
        custom[key] = value
      },
    }
    const client = await newPostHog({ customStorage })
    client.captureAi('$ai_generation')
    await client.flush()
    await client.shutdown()
    posthog = undefined

    expect(Object.keys(custom).filter((key) => key.includes('-ai-'))).toEqual([])
    expect(Object.keys(cache).filter((key) => key.startsWith('cache/'))).toEqual([])
  })

  it('keeps AI events from an earlier launch when flush() runs before storage has loaded', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog()
    earlier.captureAi('$ai_generation')
    await earlier.shutdown()
    posthog = undefined

    respond = () => ({ status: 200, body: { results: {} } })
    requests = []
    expoFiles.readDelayMs = 50
    posthog = new PostHog('test-token', {
      flushInterval: 0,
      preloadFeatureFlags: false,
      captureAppLifecycleEvents: false,
      captureAiCompression: 'none',
      disableCompression: true,
    })
    const early = posthog.flush()
    await posthog.ready()
    await early
    await posthog.flush()

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('returns undefined and queues nothing when before_send drops the event', async () => {
    const client = await newPostHog({ before_send: () => null })

    expect(client.captureAi('$ai_generation')).toBeUndefined()
    await client.flush()

    expect(requests).toEqual([])
  })

  it('compresses AI requests with gzip by default, separately from disableCompression', async () => {
    const client = await newPostHog({ captureAiCompression: undefined, disableCompression: true })
    const fetchMock = (globalThis as any).window.fetch as vi.Mock
    fetchMock.mockImplementation(async (url: string, options: any) => {
      const path = new URL(String(url)).pathname
      requests.push({ path, headers: options.headers, body: { batch: [] } })
      return {
        status: 200,
        headers: { get: () => null },
        json: async () => ({ results: {} }),
        text: async () => '{}',
      }
    })

    client.captureAi('$ai_generation')
    client.capture('button_clicked')
    await client.flush()

    const encoding = (path: string): string | undefined =>
      requests.find((request) => request.path === path)?.headers['Content-Encoding']
    expect(encoding(AI_PATH)).toBe('gzip')
    expect(encoding(ANALYTICS_PATH)).toBeUndefined()
  })

  it('does not resend AI events from routine analytics flushes during the AI resend wait', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(1)
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 1 })
    client.captureAi('$ai_generation')
    await new Promise((resolve) => setTimeout(resolve, 100))
    for (const name of ['first', 'second', 'third']) {
      client.capture(name)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    randomSpy.mockRestore()

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
    expect(sent(ANALYTICS_PATH).flat()).toEqual(['first', 'second', 'third'])
  })

  it('does not send AI events left from an earlier launch when the SDK is disabled', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog()
    earlier.captureAi('$ai_generation')
    await earlier.shutdown()
    requests = []
    respond = () => ({ status: 200, body: { results: {} } })

    const disabled = await newPostHog({ disabled: true, flushInterval: 20 })
    await disabled.flush()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(sent(AI_PATH)).toEqual([])
  })

  const newPostHogWithSlowStorage = (options: PostHogOptions = {}): PostHog => {
    expoFiles.readDelayMs = 50
    posthog = new PostHog('test-token', {
      flushInterval: 0,
      preloadFeatureFlags: false,
      captureAppLifecycleEvents: false,
      captureAiCompression: 'none',
      disableCompression: true,
      ...options,
    })
    return posthog
  }

  it('sends an AI event captured before initialization when flush() is called before ready()', async () => {
    const client = newPostHogWithSlowStorage()

    client.captureAi('$ai_generation')
    await client.flush()

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('starts no more AI requests once the shutdown deadline passes', async () => {
    const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    respond = async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
      return { status: 200, body: { results: {} } }
    }
    const client = await newPostHog({ flushAt: 10 })
    // Each event is over half the 5 MiB batch target, so they go in separate requests.
    const threeMiB = 'x'.repeat(3 * 1024 * 1024)

    try {
      client.captureAi('$ai_generation', { blob: threeMiB })
      client.captureAi('$ai_span', { blob: threeMiB })
      await client.shutdown(50)
      await new Promise((resolve) => setTimeout(resolve, 600))

      expect(sent(AI_PATH)).toEqual([['$ai_generation']])
    } finally {
      posthog = undefined
      logs.forEach((spy) => spy.mockRestore())
    }
  })

  it('returns the uuid of its own event when a capture listener calls captureAi()', async () => {
    const client = await newPostHog({ flushAt: 10 })
    client.on('capture', (event) => {
      if (event.event === '$ai_generation') {
        client.captureAi('$ai_span')
      }
    })

    const uuid = client.captureAi('$ai_generation')
    await client.flush()

    const generation = requests.flatMap((request) => request.body.batch).find((e) => e.event === '$ai_generation')
    expect(uuid).toBe(generation?.uuid)
  })

  it('keeps an AI event captured before a persisted opt-in has loaded', async () => {
    const earlier = await newPostHog({ defaultOptIn: false })
    earlier.optIn()
    await earlier.shutdown()
    posthog = undefined

    const client = newPostHogWithSlowStorage({ defaultOptIn: false })
    const uuid = client.captureAi('$ai_generation')
    await client.ready()
    await client.flush()

    expect(uuid).toEqual(expect.any(String))
    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('activates a session replay event trigger only for an AI event the lane queued', async () => {
    const client = await newPostHog({ flushAt: 10, captureAiMaxEventBytes: 2000 })
    vi.spyOn((client as any)._logger, 'warn').mockImplementation(() => {})
    const trigger = vi.spyOn(client as any, '_maybeActivateEventTrigger')

    expect(client.captureAi('$ai_generation', { blob: 'x'.repeat(100_000) })).toBeUndefined()
    expect(trigger).not.toHaveBeenCalledWith('$ai_generation')

    client.captureAi('$ai_generation', { $ai_input: 'short' })
    expect(trigger).toHaveBeenCalledWith('$ai_generation')
  })

  it('activates session replay trigger groups only for an AI event the lane queued', async () => {
    const client = await newPostHog({ flushAt: 10, captureAiMaxEventBytes: 2000 })
    vi.spyOn((client as any)._logger, 'warn').mockImplementation(() => {})
    const triggerGroups = vi.spyOn(client as any, '_maybeActivateTriggerGroups')

    expect(client.captureAi('$ai_generation', { blob: 'x'.repeat(100_000) })).toBeUndefined()
    expect(triggerGroups).not.toHaveBeenCalled()

    client.captureAi('$ai_generation', { $ai_input: 'short' })
    expect(triggerGroups).toHaveBeenCalledWith('$ai_generation', expect.objectContaining({ $ai_input: 'short' }))
  })

  it('logs only the name and uuid of an AI event in debug mode', async () => {
    const client = await newPostHog({ flushAt: 10 })
    const info = vi.spyOn((client as any)._logger, 'info').mockImplementation(() => {})
    client.debug()

    const uuid = client.captureAi('$ai_generation', { $ai_input: 'private prompt' })

    const logged = JSON.stringify(info.mock.calls)
    expect(logged).not.toContain('private prompt')
    expect(info).toHaveBeenCalledWith('capture', { event: '$ai_generation', uuid })
  })

  it('sends AI events captured before initialization when shutdown() is called before ready()', async () => {
    const client = newPostHogWithSlowStorage({ flushAt: 10 })

    client.captureAi('$ai_generation')
    client.captureTraceFeedback('trace-1', 'great answer')
    client.captureTraceMetric('trace-1', 'score', 1)
    await client.shutdown()
    posthog = undefined

    expect(sent(AI_PATH)).toEqual([['$ai_generation', '$ai_feedback', '$ai_metric']])
  })

  it('sends AI events from an earlier launch when shutdown() is called before ready()', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const earlier = await newPostHog()
    earlier.captureAi('$ai_generation')
    await earlier.shutdown()
    posthog = undefined
    respond = () => ({ status: 200, body: { results: {} } })
    requests = []

    const client = newPostHogWithSlowStorage()
    await client.shutdown()
    posthog = undefined

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('returns undefined and stores nothing when captureAi() is called after shutdown()', async () => {
    const client = await newPostHog()
    const captured: unknown[] = []
    client.on('capture', (event) => captured.push(event))
    await client.shutdown()
    posthog = undefined

    expect(client.captureAi('$ai_generation')).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 150))

    expect(captured).toEqual([])
    expect(storedFiles()).toEqual([])
  })

  it('returns the uuid sent on the wire when before_send sets an uppercase uuid', async () => {
    const client = await newPostHog({
      flushAt: 10,
      before_send: (event) => (event ? { ...event, uuid: '0198C0DE-1234-7ABC-8DEF-0123456789AB' } : event),
    })

    const captured: { uuid?: string }[] = []
    client.on('capture', (event) => captured.push(event))

    const uuid = client.captureAi('$ai_generation')
    await client.flush()

    expect(uuid).toBe('0198c0de-1234-7abc-8def-0123456789ab')
    expect(requests[0].body.batch[0].uuid).toBe(uuid)
    expect(captured.map((event) => event.uuid)).toEqual([uuid])
  })

  it('writes each AI event file once when sends keep failing', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    await client.flush()

    ;(client as any)._aiLane._resendAt = 0
    await client.flush()
    ;(client as any)._aiLane._resendAt = 0
    await client.flush()

    expect(sent(AI_PATH)).toHaveLength(3)
    expect(aiFileWrites()).toHaveLength(1)
  })

  it('halves the AI batch on 413 and sends every event', async () => {
    respond = (request) =>
      request.path === AI_PATH && request.body.batch.length > 1
        ? { status: 413 }
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10 })

    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })
    await client.flush()

    expect(requests.filter((r) => r.path === AI_PATH).map((r) => r.body.batch.length)).toEqual([2, 1, 1])
  })

  it('halves the AI batch after a request times out, so a slow network still sends every event', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond = (request) =>
      request.path === AI_PATH && request.body.batch.length > 1
        ? new Promise<never>(() => {})
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10, captureAiRequestTimeoutMs: 20 })

    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })
    await client.flush()
    endResendWait(client)
    await client.flush()

    expect(requests.filter((r) => r.path === AI_PATH).map((r) => r.body.batch.length)).toEqual([2, 1, 1])
  })

  it('doubles the AI batch back after a timeout once batches are delivered again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let slow = true
    respond = (request) =>
      slow && request.path === AI_PATH && request.body.batch.length > 1
        ? new Promise<never>(() => {})
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 20, captureAiRequestTimeoutMs: 20 })

    for (let index = 0; index < 4; index++) {
      client.captureAi('$ai_generation', { index })
    }
    await client.flush()
    endResendWait(client)
    slow = false
    await client.flush()
    for (let index = 0; index < 8; index++) {
      client.captureAi('$ai_generation', { index })
    }
    await client.flush()

    expect(requests.filter((r) => r.path === AI_PATH).map((r) => r.body.batch.length)).toEqual([4, 2, 2, 8])
  })

  it('keeps the AI batch size a 413 sets after a timeout lowered it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let slow = true
    respond = (request) => {
      if (request.path !== AI_PATH || request.body.batch.length === 1) {
        return { status: 200, body: { results: {} } }
      }
      return slow ? new Promise<never>(() => {}) : { status: 413 }
    }
    const client = await newPostHog({ flushAt: 20, captureAiRequestTimeoutMs: 20 })

    for (let index = 0; index < 4; index++) {
      client.captureAi('$ai_generation', { index })
    }
    await client.flush()
    endResendWait(client)
    slow = false
    await client.flush()

    expect(requests.filter((r) => r.path === AI_PATH).map((r) => r.body.batch.length)).toEqual([4, 2, 1, 1, 1, 1])
  })

  it('grows the AI batch back only to the size a 413 set before a timeout lowered it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let slow = true
    respond = (request) => {
      if (request.path !== AI_PATH) {
        return { status: 200, body: { results: {} } }
      }
      if (request.body.batch.length > 4) {
        return { status: 413 }
      }
      return slow && request.body.batch.length > 2
        ? new Promise<never>(() => {})
        : { status: 200, body: { results: {} } }
    }
    const client = await newPostHog({ flushAt: 20, captureAiRequestTimeoutMs: 20 })

    for (let index = 0; index < 8; index++) {
      client.captureAi('$ai_generation', { index })
    }
    await client.flush()
    endResendWait(client)
    slow = false
    await client.flush()
    for (let index = 0; index < 8; index++) {
      client.captureAi('$ai_generation', { index })
    }
    await client.flush()

    expect(requests.filter((r) => r.path === AI_PATH).map((r) => r.body.batch.length)).toEqual([8, 4, 2, 4, 2, 4, 4])
  })

  it('moves a lone AI event that keeps timing out behind the queued events, and keeps it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond = (request) =>
      request.path === AI_PATH && request.body.batch.some((event) => event.properties?.index === 0)
        ? new Promise<never>(() => {})
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10, captureAiRequestTimeoutMs: 20 })

    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })
    await client.flush()
    endResendWait(client)
    await client.flush()
    endResendWait(client)
    await client.flush()

    const ai = requests.filter((request) => request.path === AI_PATH)
    expect(ai.map((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([
      [0, 1],
      [0],
      [1],
      [0],
    ])
    expect((client as any)._aiLane._events.map((item: { uuid: string }) => item.uuid)).toHaveLength(1)
  })

  it('warns once even with debug off when the AI endpoint returns 404', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond = (request) => (request.path === AI_PATH ? { status: 404 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })

    client.captureAi('$ai_generation', { index: 0 })
    await client.flush()
    endResendWait(client)
    await client.flush()

    expect(requests.filter((r) => r.path === AI_PATH)).toHaveLength(2)
    expect(warn.mock.calls).toEqual([
      [
        '[PostHog] /i/v1/ai/events returned 404. Events stay queued and are retried. If you use a reverse proxy or self-host PostHog, make sure it serves /i/v1/ai/events.',
      ],
    ])
  })

  it('drops a single AI event the server rejects with 413', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    respond = (request) => (request.path === AI_PATH ? { status: 413 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })

    client.captureAi('$ai_generation')
    await client.flush()
    await client.flush()

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('resends AI events after the resend wait', async () => {
    let failures = 1
    respond = (request) =>
      request.path === AI_PATH && failures-- > 0 ? { status: 503, body: {} } : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 1 })

    client.captureAi('$ai_generation')
    await new Promise((resolve) => setTimeout(resolve, 1800))

    expect(sent(AI_PATH)).toEqual([['$ai_generation'], ['$ai_generation']])
  })

  const identity = (request: CaptureRequest): unknown => ({
    requestId: request.headers['PostHog-Request-Id'],
    createdAt: (request.body as any).created_at,
  })
  const endResendWait = (client: PostHog): void => {
    ;(client as any)._aiLane._resendAt = 0
  }

  it('resends only the deferred AI events as a retry of their request', async () => {
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation', { index: 0 })
    await client.flush()
    client.captureAi('$ai_generation', { index: 1 })

    respond = () => ({ status: 200, body: { results: {} } })
    endResendWait(client)
    await client.flush()

    const ai = requests.filter((request) => request.path === AI_PATH)
    expect(ai.map((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([[0], [0], [1]])
    expect(identity(ai[1])).toEqual(identity(ai[0]))
    expect(ai[1].headers['PostHog-Attempt']).toBe('2')
    expect(identity(ai[2])).not.toEqual(identity(ai[0]))
    expect(ai[2].headers['PostHog-Attempt']).toBe('1')
  })

  it('resends AI events the server asked to retry as a retry of their request', async () => {
    let attempt = 0
    respond = (request) =>
      request.path === AI_PATH && ++attempt === 1
        ? {
            status: 200,
            body: {
              results: {
                [request.body.batch[0].uuid]: { result: 'ok' },
                [request.body.batch[1].uuid]: { result: 'retry', details: 'not_persisted' },
              },
            },
          }
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation', { index: 0 })
    client.captureAi('$ai_generation', { index: 1 })
    await client.flush()
    client.captureAi('$ai_generation', { index: 2 })

    endResendWait(client)
    await client.flush()

    const ai = requests.filter((request) => request.path === AI_PATH)
    expect(ai.map((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([[0, 1], [1], [2]])
    expect(identity(ai[1])).toEqual(identity(ai[0]))
    expect(ai[1].headers['PostHog-Attempt']).toBe('2')
  })

  it('holds flush() and a short shutdown() during the AI resend wait', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(1)
    respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    await client.flush()

    await client.flush()
    await client.shutdown(100)
    posthog = undefined
    randomSpy.mockRestore()

    expect(sent(AI_PATH)).toEqual([['$ai_generation']])
  })

  it('waits out the AI resend wait in shutdown() when it fits', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    let failures = 1
    respond = (request) =>
      request.path === AI_PATH && failures-- > 0 ? { status: 503 } : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    await client.flush()

    await client.shutdown(5000)
    posthog = undefined
    randomSpy.mockRestore()

    expect(sent(AI_PATH)).toEqual([['$ai_generation'], ['$ai_generation']])
  })

  it('does not flush newer AI events on a stale resend timer after a send succeeds', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    let failures = 1
    respond = (request) =>
      request.path === AI_PATH && failures-- > 0 ? { status: 503 } : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation', { index: 0 })
    await client.flush()
    endResendWait(client)
    await client.flush()

    client.captureAi('$ai_generation', { index: 1 })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    randomSpy.mockRestore()

    expect(requests.map((request) => request.body.batch.map((event) => event.properties?.index))).toEqual([[0], [0]])
  })

  it('reports an AI request still running when shutdown times out', async () => {
    respond = (request) => (request.path === AI_PATH ? new Promise(() => {}) : { status: 200, body: { results: {} } })
    const client = await newPostHog({ flushAt: 10 })
    const critical = vi.spyOn((client as any)._logger, 'critical').mockImplementation(() => {})

    client.captureAi('$ai_generation')
    await client.shutdown(100)
    posthog = undefined

    expect(critical).toHaveBeenCalledTimes(1)
    expect(critical).toHaveBeenCalledWith(expect.stringContaining('AI events'), { shutdownTimeoutMs: 100 })
  })

  it('keeps a fresh Retry-After from a resend that shutdown() waited for', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    let attempt = 0
    respond = (request) => {
      if (request.path !== AI_PATH) {
        return { status: 200, body: { results: {} } }
      }
      return ++attempt === 1 ? { status: 503 } : { status: 429, headers: { 'retry-after': '30' } }
    }
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    await client.flush()

    await client.shutdown(5000)
    posthog = undefined
    randomSpy.mockRestore()

    const ai = requests.filter((request) => request.path === AI_PATH)
    expect(ai.map((request) => request.headers['PostHog-Attempt'])).toEqual(['1', '2'])
  })

  it('waits out the resend wait of an AI request in flight when shutdown() starts', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    let failures = 1
    respond = async (request) => {
      if (request.path === AI_PATH && failures-- > 0) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        return { status: 503 }
      }
      return { status: 200, body: { results: {} } }
    }
    const client = await newPostHog({ flushAt: 1 })
    client.captureAi('$ai_generation')

    await client.shutdown(5000)
    posthog = undefined
    randomSpy.mockRestore()

    expect(sent(AI_PATH)).toEqual([['$ai_generation'], ['$ai_generation']])
  })

  it('resends AI events the server asked to retry during shutdown()', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    let attempt = 0
    respond = (request) =>
      request.path === AI_PATH && ++attempt === 1
        ? {
            status: 200,
            body: {
              results: {
                [request.body.batch[0].uuid]: { result: 'ok' },
                [request.body.batch[1].uuid]: { result: 'retry', details: 'not_persisted' },
              },
            },
          }
        : { status: 200, body: { results: {} } }
    const client = await newPostHog({ flushAt: 10 })
    client.captureAi('$ai_generation')
    client.captureAi('$ai_span')

    await client.shutdown(6000)
    posthog = undefined
    randomSpy.mockRestore()

    expect(sent(AI_PATH)).toEqual([['$ai_generation', '$ai_span'], ['$ai_span']])
  })

  describe('with storage slower than the shutdown timeout', () => {
    const slowClient = (): { client: PostHog; critical: ReturnType<typeof vi.spyOn> } => {
      expoFiles.readDelayMs = 60
      const client = new PostHog('test-token', {
        flushInterval: 0,
        flushAt: 10,
        preloadFeatureFlags: false,
        captureAppLifecycleEvents: false,
        captureAiCompression: 'none',
        disableCompression: true,
      })
      return { client, critical: vi.spyOn((client as any)._logger, 'critical').mockImplementation(() => {}) }
    }

    it('reports no AI timeout when no AI event was captured', async () => {
      const { client, critical } = slowClient()

      await client.shutdown(20)

      expect(critical).not.toHaveBeenCalledWith(expect.stringContaining('AI events'), expect.anything())
    })

    it('starts no AI request once the shutdown time is used up waiting for initialization', async () => {
      const { client } = slowClient()
      client.captureAi('$ai_generation')

      await client.shutdown(20)
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(sent(AI_PATH)).toEqual([])
    })
  })

  it('returns undefined for an AI event whose properties cannot be serialized', async () => {
    const client = await newPostHog({ flushAt: 10 })
    vi.spyOn((client as any)._logger, 'error').mockImplementation(() => {})

    const uuid = client.captureAi('$ai_generation', {
      bad: {
        toJSON: () => {
          throw new Error('boom')
        },
      },
    })
    await client.flush()

    expect(uuid).toBeUndefined()
    expect(sent(AI_PATH)).toEqual([])
  })

  describe('two clients with the same token', () => {
    let second: PostHog | undefined

    afterEach(async () => {
      await second?.shutdown()
      second = undefined
    })

    const leaveStoredEvent = async (): Promise<void> => {
      respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
      const earlier = await newPostHog()
      earlier.captureAi('$ai_generation')
      await earlier.shutdown()
      posthog = undefined
      respond = () => ({ status: 200, body: { results: {} } })
      requests = []
    }

    const newSecondPostHog = async (): Promise<PostHog> => {
      const client = new PostHog('test-token', {
        flushInterval: 0,
        preloadFeatureFlags: false,
        captureAppLifecycleEvents: false,
        captureAiCompression: 'none',
        disableCompression: true,
      })
      await client.ready()
      return client
    }

    it('sends AI events from an earlier launch once when both flush at the same time', async () => {
      await leaveStoredEvent()
      const first = await newPostHog()
      second = await newSecondPostHog()

      await Promise.all([first.flush(), second.flush()])

      expect(sent(AI_PATH)).toEqual([['$ai_generation']])
      expect(storedFiles()).toEqual([])
    })

    it('sends AI events from an earlier launch from a client created after the first shuts down', async () => {
      await leaveStoredEvent()
      const first = await newPostHog()
      second = await newSecondPostHog()
      respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
      await first.shutdown()
      posthog = undefined
      respond = () => ({ status: 200, body: { results: {} } })
      requests = []

      const third = await newPostHog()
      await third.flush()

      expect(sent(AI_PATH)).toEqual([['$ai_generation']])
      expect(storedFiles()).toEqual([])
    })

    it('leaves a running client its own AI events when a later client restores the folder', async () => {
      const first = await newPostHog()
      second = await newSecondPostHog()
      second.captureAi('$ai_span')
      await (second as any)._aiLane.waitForPersist()
      await first.shutdown()
      posthog = undefined

      const third = await newPostHog()
      await Promise.all([second.flush(), third.flush()])

      expect(sent(AI_PATH)).toEqual([['$ai_span']])
      expect(storedFiles()).toEqual([])
    })

    it('restores what a shut down client left while another client is still running', async () => {
      await newPostHog()
      second = await newSecondPostHog()
      respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
      second.captureAi('$ai_span')
      await second.shutdown()
      second = undefined
      respond = () => ({ status: 200, body: { results: {} } })
      requests = []

      second = await newSecondPostHog()
      await second.flush()

      expect(sent(AI_PATH)).toEqual([['$ai_span']])
    })

    it("keeps a later client's claim when a stopped client is stopped again", async () => {
      respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
      const first = await newPostHog()
      first.captureAi('$ai_span')
      await first.flush()
      await (first as any)._aiLane.waitForPersist()
      ;(first as any)._aiLane.stop()
      respond = () => ({ status: 200, body: { results: {} } })
      second = await newSecondPostHog()
      // PostHog.shutdown() stops its lane more than once.
      ;(first as any)._aiLane.stop()
      requests = []

      const third = await newPostHog()
      await Promise.all([second.flush(), third.flush()])

      expect(sent(AI_PATH)).toEqual([['$ai_span']])
    })

    it('sends only its own AI events from the second client', async () => {
      await leaveStoredEvent()
      await newPostHog()
      second = await newSecondPostHog()

      second.captureAi('$ai_span')
      await second.flush()

      expect(sent(AI_PATH)).toEqual([['$ai_span']])
    })
  })

  describe('AI event cap learned from capture', () => {
    const CONTENT_PROPERTIES = [
      '$ai_input',
      '$ai_output',
      '$ai_output_choices',
      '$ai_input_state',
      '$ai_output_state',
      '$ai_tools',
    ]
    let errors: any[]
    let warn: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      errors = []
      warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      warn.mockRestore()
    })

    const newClient = async (options: PostHogOptions = {}, token = 'test-token'): Promise<PostHog> => {
      posthog = new PostHog(token, {
        flushInterval: 0,
        flushAt: 10,
        preloadFeatureFlags: false,
        captureAppLifecycleEvents: false,
        captureAiCompression: 'none',
        disableCompression: true,
        ...options,
      })
      vi.spyOn((posthog as any)._logger, 'warn').mockImplementation(() => {})
      posthog.on('error', (error) => errors.push(error))
      await posthog.ready()
      return posthog
    }

    /** Answers AI requests with `responses` in order, then with plain 200s. */
    const answerAi = (...responses: CaptureResponse[]): void => {
      respond = (request) =>
        request.path === AI_PATH
          ? (responses.shift() ?? { status: 200, body: { results: {} } })
          : { status: 200, body: { results: {} } }
    }

    // Lower case on purpose: the header is read case-insensitively, and the fetch stub looks names up in lower case.
    const capResponse = (
      cap: string | undefined,
      status = 200,
      results: Record<string, unknown> = {}
    ): CaptureResponse => ({
      status,
      body: { results },
      headers: cap === undefined ? {} : { 'posthog-max-event-bytes': cap },
    })

    const tooBig = (limit: number, size: number): Record<string, unknown> => ({
      result: 'drop',
      details: 'ai_event_too_big',
      limit,
      size,
    })

    const captureOfSize = (client: PostHog, bytes: number, event = '$ai_generation'): string =>
      client.captureAi(event, {
        $ai_model: 'model-a',
        $ai_input: 'x'.repeat(bytes),
        $ai_output_choices: [{ role: 'assistant' }],
      })!

    /** Flushes one small event answered with `response`, so the client reads its header. */
    const learnFrom = async (client: PostHog, response: CaptureResponse): Promise<void> => {
      answerAi(response)
      client.captureAi('$ai_span', {})
      await client.flush()
      answerAi()
    }

    const sentCopiesOf = (uuid: string): any[] =>
      requests
        .filter((request) => request.path === AI_PATH)
        .flatMap((request) => request.body.batch)
        .filter((event) => event.uuid === uuid)

    const hasContent = (event: any): boolean => '$ai_input' in event.properties

    const capWarnings = (): string[] =>
      warn.mock.calls
        .map((args: unknown[]) => args.join(' '))
        .filter((message: string) => message.includes('captureAiMaxEventBytes'))

    const storedEventOf = (uuid: string): { file: string; event: any } | undefined => {
      const file = storedFiles().find((path) => path.endsWith(`_${uuid}.event`))
      return file === undefined ? undefined : { file, event: JSON.parse(cache[file]) }
    }

    it('starts at 12000000 bytes and raises the limit to a larger cap from capture', async () => {
      const client = await newClient()
      const before = captureOfSize(client, 12_500_000)
      await learnFrom(client, capResponse('13000000'))

      const after = captureOfSize(client, 12_500_000)
      await client.flush()

      expect(sentCopiesOf(before).map(hasContent)).toEqual([false])
      expect(sentCopiesOf(after).map(hasContent)).toEqual([true])
      expect(errors).toEqual([])
    })

    it('lowers the limit to a smaller cap from capture, stripping a larger event before sending it', async () => {
      const client = await newClient()
      await learnFrom(client, capResponse('5000000'))

      const uuid = captureOfSize(client, 6_000_000)
      await client.flush()

      const [sentEvent] = sentCopiesOf(uuid)
      expect(sentCopiesOf(uuid)).toHaveLength(1)
      expect(hasContent(sentEvent)).toBe(false)
      expect(sentEvent.properties.$ai_content_removal_reason).toBe('event_too_large')
      expect(sentEvent.properties.$ai_event_bytes_before_removal).toBeGreaterThan(6_000_000)
    })

    it.each([400, 402])('learns the cap from an HTTP %s response and drops the batch as before', async (status) => {
      const client = await newClient()
      await learnFrom(client, capResponse('5000000', status))

      expect(errors).toHaveLength(1)
      expect(String(errors[0].cause?.message)).toContain(`HTTP ${status}`)

      const uuid = captureOfSize(client, 6_000_000)
      await client.flush()
      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
    })

    it('learns the cap from an HTTP 503 response and keeps the batch for the resend wait as before', async () => {
      const client = await newClient()
      await learnFrom(client, capResponse('5000000', 503))

      expect(errors).toEqual([])
      expect(storedFiles()).toHaveLength(1)

      const uuid = captureOfSize(client, 6_000_000)
      ;(client as any)._aiLane._resendAt = 0
      await client.flush()
      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
    })

    it.each(['', '12MB', '-1', '0', '999999', '48000001', '1e7'])('ignores a malformed cap %j', async (cap) => {
      const client = await newClient()
      await learnFrom(client, capResponse('13000000'))
      await learnFrom(client, capResponse(cap))

      const under = captureOfSize(client, 12_500_000)
      const over = captureOfSize(client, 13_500_000)
      await client.flush()

      expect(sentCopiesOf(under).map(hasContent)).toEqual([true])
      expect(sentCopiesOf(over).map(hasContent)).toEqual([false])
    })

    it('keeps the last learned cap when a response has no header', async () => {
      const client = await newClient()
      await learnFrom(client, capResponse('13000000'))
      await learnFrom(client, capResponse(undefined))

      const uuid = captureOfSize(client, 12_500_000)
      await client.flush()

      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
    })

    it('keeps a captureAiMaxEventBytes below the learned cap, without a warning', async () => {
      const client = await newClient({ captureAiMaxEventBytes: 2_000_000 })
      await learnFrom(client, capResponse('12000000'))

      const uuid = captureOfSize(client, 3_000_000)
      await client.flush()

      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
      expect(capWarnings()).toEqual([])
    })

    it('uses a captureAiMaxEventBytes above the starting cap until capture names a lower cap, warning once', async () => {
      const client = await newClient({ captureAiMaxEventBytes: 30_000_000 })
      const before = captureOfSize(client, 20_000_000)
      await client.flush()
      await learnFrom(client, capResponse('12000000'))
      await learnFrom(client, capResponse('12000000'))

      const after = captureOfSize(client, 20_000_000)
      await client.flush()

      expect(sentCopiesOf(before).map(hasContent)).toEqual([true])
      expect(sentCopiesOf(after).map(hasContent)).toEqual([false])
      expect(capWarnings()).toEqual([
        "[PostHog] captureAiMaxEventBytes is 30000000 bytes but this project's cap is 12000000; larger AI events lose their content",
      ])
    })

    it.each([0, -5, 0.5, Number.NaN, '5000000'])(
      'treats a captureAiMaxEventBytes of %j as unset, with one log',
      async (option) => {
        const client = await newClient({ captureAiMaxEventBytes: option as number })
        const uuid = captureOfSize(client, 11_000_000)
        await client.flush()

        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
        expect(capWarnings()).toEqual([
          '[PostHog] captureAiMaxEventBytes must be an integer from 1 to 48000000; using the default.',
        ])
      }
    )

    it('clamps a captureAiMaxEventBytes above 48000000 down to it, with one log', async () => {
      const client = await newClient({ captureAiMaxEventBytes: 50_000_000 })
      const under = captureOfSize(client, 47_000_000)
      await client.flush()
      const over = captureOfSize(client, 49_000_000)
      await client.flush()

      expect(sentCopiesOf(under).map(hasContent)).toEqual([true])
      expect(sentCopiesOf(over).map(hasContent)).toEqual([false])
      expect(capWarnings()).toEqual([
        '[PostHog] captureAiMaxEventBytes must be an integer from 1 to 48000000; using 48000000.',
      ])
    })

    it('sizes a stored event against a cap learned from an earlier batch of the same flush, rewriting its file', async () => {
      const client = await newClient()
      answerAi(capResponse('5000000'), { status: 503 })
      client.captureAi('$ai_span', {})
      const queued = captureOfSize(client, 6_000_000)
      await client.flush()

      expect(requests.filter((request) => request.path === AI_PATH)).toHaveLength(2)
      expect(sentCopiesOf(queued).map(hasContent)).toEqual([false])
      const stored = storedEventOf(queued)!
      const [written, rewritten] = aiFileWrites().filter((file) => file.endsWith(`_${queued}.event`))
      expect(rewritten).toBe(stored.file)
      // The name's leading UUIDv7 keeps the event's place in the queue on the next launch.
      expect(rewritten.slice(0, AI_DIR.length + 36)).toBe(written.slice(0, AI_DIR.length + 36))
      expect(storedFiles()).toEqual([stored.file])
      expect(hasContent(stored.event)).toBe(false)
      expect(stored.event.properties.$ai_content_removal_reason).toBe('event_too_large')
    })

    describe('an event capture refuses for its size', () => {
      it('is sent once more without its content, under the same uuid, and reported delivered', async () => {
        const client = await newClient()
        const uuid = captureOfSize(client, 11_000_000)
        answerAi(capResponse(undefined, 200, { [uuid]: tooBig(10_000_000, 11_000_200) }))
        await client.flush()

        const [first, resent] = sentCopiesOf(uuid)
        expect(sentCopiesOf(uuid)).toHaveLength(2)
        expect(hasContent(first)).toBe(true)
        for (const name of CONTENT_PROPERTIES) {
          expect(resent.properties).not.toHaveProperty(name)
        }
        expect(resent.properties).toMatchObject({
          $ai_model: 'model-a',
          $ai_content_removal_reason: 'event_too_large',
          $ai_event_bytes_before_removal: new TextEncoder().encode(JSON.stringify(first.properties)).length,
        })
        expect(errors).toEqual([])
        expect(storedFiles()).toEqual([])

        const next = captureOfSize(client, 11_000_000)
        await client.flush()
        expect(sentCopiesOf(next).map(hasContent)).toEqual([false])
      })

      it('is rewritten in its file when the resend is kept, and sent without its content on the next launch', async () => {
        const earlier = await newClient()
        const uuid = captureOfSize(earlier, 20_000)
        let refused = false
        respond = (request) => {
          if (request.path !== AI_PATH) {
            return { status: 200, body: { results: {} } }
          }
          if (refused) {
            return { status: 503 }
          }
          refused = true
          return capResponse(undefined, 200, { [uuid]: tooBig(10_000, 21_000) })
        }
        await earlier.flush()

        const stored = storedEventOf(uuid)!
        expect(hasContent(stored.event)).toBe(false)
        expect(storedFiles()).toEqual([stored.file])

        await earlier.shutdown()
        posthog = undefined
        answerAi()
        requests = []
        await newClient()
        await posthog!.flush()
        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
        expect(errors).toEqual([])
      })

      it('keeps its original file when writing the stripped copy fails', async () => {
        const client = await newClient()
        const uuid = captureOfSize(client, 20_000)
        await vi.waitFor(() => expect(storedEventOf(uuid)).toBeDefined())
        const original = storedEventOf(uuid)!.file
        let refused = false
        respond = (request) => {
          if (request.path !== AI_PATH) {
            return { status: 200, body: { results: {} } }
          }
          if (refused) {
            return { status: 503 }
          }
          refused = true
          expoFiles.failingWrites = true
          return capResponse(undefined, 200, { [uuid]: tooBig(10_000, 21_000) })
        }
        await client.flush()
        expoFiles.failingWrites = false

        expect(storedFiles()).toEqual([original])
        expect(hasContent(storedEventOf(uuid)!.event)).toBe(true)
      })

      // Stripping this much content adds back as many bytes as it removes, so the stripped copy's file has the same name.
      const captureStrippedToSameSize = (client: PostHog): string =>
        client.captureAi('$ai_generation', { $ai_input: 'a'.repeat(70), pad: 'b'.repeat(1000) })!

      it('keeps its file when the stripped copy has the same size, so its file the same name', async () => {
        const client = await newClient()
        const uuid = captureStrippedToSameSize(client)
        await vi.waitFor(() => expect(storedEventOf(uuid)).toBeDefined())
        const original = storedEventOf(uuid)!.file
        answerAi({ status: 413 }, { status: 503 })
        await client.flush()

        expect(aiFileWrites()).toEqual([original, original])
        expect(storedFiles()).toEqual([original])
        expect(hasContent(storedEventOf(uuid)!.event)).toBe(false)
      })

      it('keeps its file when writing a stripped copy of the same size fails', async () => {
        const client = await newClient()
        const uuid = captureStrippedToSameSize(client)
        await vi.waitFor(() => expect(storedEventOf(uuid)).toBeDefined())
        const original = storedEventOf(uuid)!.file
        let refused = false
        respond = (request) => {
          if (request.path !== AI_PATH) {
            return { status: 200, body: { results: {} } }
          }
          if (refused) {
            return { status: 503 }
          }
          refused = true
          expoFiles.failingWrites = true
          return { status: 413 }
        }
        await client.flush()
        expoFiles.failingWrites = false

        expect(storedFiles()).toEqual([original])
        expect(hasContent(storedEventOf(uuid)!.event)).toBe(true)
      })

      it('is reported dropped when the resend is refused too, after exactly two sends', async () => {
        const client = await newClient()
        const uuid = captureOfSize(client, 11_000_000)
        const refusal = capResponse(undefined, 200, { [uuid]: tooBig(10_000_000, 11_000_200) })
        answerAi(refusal, refusal, refusal)
        await client.flush()

        expect(sentCopiesOf(uuid)).toHaveLength(2)
        expect(errors.map((error) => error.drops)).toEqual([[{ uuid, details: 'ai_event_too_big' }]])
        expect(storedFiles()).toEqual([])
      })

      it('is reported dropped without a resend when it has no content to remove', async () => {
        const client = await newClient()
        const uuid = client.captureAi('$ai_span', { pad: 'x'.repeat(100) })!
        answerAi(capResponse(undefined, 200, { [uuid]: tooBig(50, 150) }))
        await client.flush()

        expect(sentCopiesOf(uuid)).toHaveLength(1)
        expect(errors.map((error) => error.drops)).toEqual([[{ uuid, details: 'ai_event_too_big' }]])
      })

      it('is reported dropped without a resend when it is still over the limit without its content', async () => {
        const client = await newClient()
        const uuid = client.captureAi('$ai_generation', {
          $ai_input: 'x'.repeat(1_000_000),
          pad: 'y'.repeat(1_100_000),
        })!
        answerAi(capResponse(undefined, 200, { [uuid]: tooBig(1_000_000, 2_100_100) }))
        await client.flush()

        expect(sentCopiesOf(uuid)).toHaveLength(1)
        expect(errors.map((error) => error.drops)).toEqual([[{ uuid, details: 'ai_event_too_big' }]])
        expect(storedFiles()).toEqual([])
      })

      it('is sent once more without its content after a 413 for a request of only that event', async () => {
        const client = await newClient()
        const uuid = captureOfSize(client, 1000)
        answerAi({ status: 413 })
        await client.flush()

        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true, false])
        expect(errors).toEqual([])

        const next = captureOfSize(client, 1000)
        await client.flush()
        expect(sentCopiesOf(next).map(hasContent)).toEqual([true])
      })

      it('leaves a 413 for a request of several events to halve the batch, with their content', async () => {
        const client = await newClient()
        const uuids = [captureOfSize(client, 1000), captureOfSize(client, 1000)]
        answerAi({ status: 413 })
        await client.flush()

        expect(
          requests.filter((request) => request.path === AI_PATH).map((request) => request.body.batch.map((e) => e.uuid))
        ).toEqual([uuids, [uuids[0]], [uuids[1]]])
        expect(uuids.flatMap((uuid) => sentCopiesOf(uuid).map(hasContent))).toEqual([true, true, true, true])
        expect(errors).toEqual([])
      })

      it('is resent at once although the AI lane never retries within a request', async () => {
        const client = await newClient()
        const refused = captureOfSize(client, 20_000)
        const other = captureOfSize(client, 20_000, '$ai_span')
        answerAi(capResponse(undefined, 200, { [refused]: tooBig(10_000, 21_000) }))
        await client.flush()

        const batches = requests
          .filter((request) => request.path === AI_PATH)
          .map((request) => request.body.batch.map((event) => event.uuid))
        expect(batches).toEqual([[refused, other], [refused]])
        expect(errors).toEqual([])
      })

      it('waits with retry events and goes out with them after the resend wait', async () => {
        const client = await newClient()
        const refused = captureOfSize(client, 20_000)
        const retried = captureOfSize(client, 20_000, '$ai_span')
        answerAi(capResponse(undefined, 200, { [refused]: tooBig(10_000, 21_000), [retried]: { result: 'retry' } }))
        await client.flush()

        expect(sentCopiesOf(refused).map(hasContent)).toEqual([true])
        expect(hasContent(storedEventOf(refused)!.event)).toBe(false)

        ;(client as any)._aiLane._resendAt = 0
        await client.flush()

        const batches = requests
          .filter((request) => request.path === AI_PATH)
          .map((request) => request.body.batch.map((event) => event.uuid))
        expect(batches).toEqual([
          [refused, retried],
          [refused, retried],
        ])
        expect(sentCopiesOf(refused).map(hasContent)).toEqual([true, false])
        expect(errors).toEqual([])
      })
    })

    describe('across launches', () => {
      const learnAndShutDown = async (cap: string): Promise<void> => {
        const earlier = await newClient()
        await learnFrom(earlier, capResponse(cap))
        await earlier.shutdown()
        posthog = undefined
        requests = []
      }

      it('starts a relaunch from the cap capture named before', async () => {
        await learnAndShutDown('5000000')

        const client = await newClient()
        const uuid = captureOfSize(client, 6_000_000)
        await client.flush()

        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
      })

      it('keeps a cap learned while storage loaded over the one stored by an earlier launch', async () => {
        await learnAndShutDown('13000000')

        expoFiles.stateReadDelayMs = 200
        posthog = new PostHog('test-token', {
          flushInterval: 0,
          preloadFeatureFlags: false,
          captureAppLifecycleEvents: false,
        })
        ;(posthog as any)._learnAiEventCap('5000000')
        await posthog.ready()
        await posthog.shutdown()
        posthog = undefined
        expoFiles.stateReadDelayMs = 0

        const relaunched = await newClient()
        const uuid = captureOfSize(relaunched, 6_000_000)
        await relaunched.flush()
        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
      })

      it("sizes an earlier launch's stored event against the cap it stored, though storage loads after the flush timer", async () => {
        const earlier = await newClient()
        await learnFrom(earlier, capResponse('24000000'))
        answerAi({ status: 503 })
        const uuid = captureOfSize(earlier, 15_000_000)
        await earlier.flush()
        respond = (request) => (request.path === AI_PATH ? { status: 503 } : { status: 200, body: { results: {} } })
        await earlier.shutdown()
        posthog = undefined
        requests = []

        answerAi()
        expoFiles.stateReadDelayMs = 200
        await newClient({ flushInterval: 20 })
        await vi.waitFor(() => expect(sentCopiesOf(uuid)).toHaveLength(1))

        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
      })

      it('stores a cap learned before storage has loaded only once it has, keeping what was stored', async () => {
        const earlier = await newClient()
        expect(earlier.getAnonymousId()).toBeTruthy()
        await earlier.shutdown()
        expoFiles.write.mockClear()

        expoFiles.stateReadDelayMs = 300
        posthog = new PostHog('test-token', {
          flushInterval: 0,
          preloadFeatureFlags: false,
          captureAppLifecycleEvents: false,
        })
        ;(posthog as any)._learnAiEventCap('5000000')
        await posthog.ready()
        await posthog.shutdown()
        posthog = undefined
        expoFiles.stateReadDelayMs = 0

        const stateWrites = expoFiles.write.mock.calls.filter(([path]) => path.startsWith('.posthog-rn-test-token'))
        expect(stateWrites.length).toBeGreaterThan(0)
        // A write before the load finished would hold only the cap, without the identity stored by the earlier launch.
        expect(stateWrites.every(([, content]) => 'anonymous_id' in JSON.parse(content).content)).toBe(true)
        const relaunched = await newClient()
        const uuid = captureOfSize(relaunched, 6_000_000)
        await relaunched.flush()
        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
      })

      it('ignores a stored cap below 1000000 bytes', async () => {
        await learnAndShutDown('5000000')
        const [stateFile] = Object.keys(cache).filter((path) => cache[path].includes('capture_ai_max_event_bytes'))
        cache[stateFile] = cache[stateFile].replace('5000000', '999999')

        const client = await newClient()
        const uuid = captureOfSize(client, 2_000_000)
        await client.flush()

        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
      })

      it('keeps the cap for its project token, so a client with another token does not use it', async () => {
        await learnAndShutDown('5000000')

        const client = await newClient({}, 'other-token')
        const uuid = captureOfSize(client, 6_000_000)
        await client.flush()

        expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
      })

      it('keeps the cap through reset(), and never sends it as an event property', async () => {
        const client = await newClient()
        await learnFrom(client, capResponse('5000000'))
        client.capture('before_reset')
        const beforeReset = captureOfSize(client, 6_000_000)
        client.reset()
        client.capture('after_reset')
        const afterReset = captureOfSize(client, 6_000_000)
        await client.flush()

        expect([beforeReset, afterReset].flatMap((uuid) => sentCopiesOf(uuid).map(hasContent))).toEqual([false, false])
        const sentProperties = requests.flatMap((request) =>
          request.body.batch.map((event) => JSON.stringify(event.properties ?? {}))
        )
        expect(sentProperties.length).toBeGreaterThan(4)
        for (const properties of sentProperties) {
          expect(properties).not.toMatch(/max_?event_?bytes/i)
          expect(properties).not.toContain('5000000')
        }

        await client.shutdown()
        posthog = undefined
        requests = []
        const relaunched = await newClient()
        const next = captureOfSize(relaunched, 6_000_000)
        await relaunched.flush()
        expect(sentCopiesOf(next).map(hasContent)).toEqual([false])
      })
    })
  })
})
