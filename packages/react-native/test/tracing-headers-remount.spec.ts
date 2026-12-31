import { AppState, Linking, Platform } from 'react-native'
import { PostHog } from '../src'

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '3.1.0',
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => true),
    identify: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
    setOptOut: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    getSessionReplayDebugProperties: vi.fn(async () => ({})),
    isReplayNetworkCaptureSupported: vi.fn(() => true),
    captureNetworkEvent: vi.fn(async () => true),
    getSessionReplayNetworkState: vi.fn(async () => null),
    addSessionReplayNetworkStateListener: vi.fn(() => () => {}),
  },
}))
Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('tracing headers after a client is replaced', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it.each([
    ['', false],
    [' and network capture wraps fetch in between', true],
  ])('sends the new client identity%s', async (_label, captureNetworkHeaders) => {
    Platform.OS = 'ios'
    const baseFetch = vi.fn(async (_input: any, _init?: any) => new Response('{}', { status: 200 }))
    globalThis.fetch = baseFetch as any
    const cache: Record<string, string> = {}
    const customStorage = {
      getItem: async (key: string) => cache[key] ?? null,
      setItem: async (key: string, value: string) => {
        cache[key] = value
      },
    }
    const createClient = async (): Promise<PostHog> => {
      const client = new PostHog('tok', {
        customStorage,
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        addTracingHeaders: ['api.example.com'],
        sessionReplayConfig: { captureNetworkHeaders },
      })
      await client.ready()
      return client
    }

    const first = await createClient()
    first.identify('user-a')
    await first.shutdown()
    const second = await createClient()
    second.reset()
    second.identify('user-b')

    baseFetch.mockClear()
    await globalThis.fetch('https://api.example.com/x')

    const headers = baseFetch.mock.calls[0][1]!.headers as Headers
    expect(headers.get('X-POSTHOG-DISTINCT-ID')).toBe('user-b')
    await second.shutdown()
  })
})

describe('tracing headers after shutdown()', () => {
  const originalFetch = globalThis.fetch
  const API_URL = 'https://api.example.com/x'
  let baseFetch: ReturnType<typeof vi.fn>

  beforeEach(() => {
    Platform.OS = 'ios'
    baseFetch = vi.fn(async (_input: any, _init?: any) => new Response('{}', { status: 200 }))
    globalThis.fetch = baseFetch as any
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  const createClient = ({
    token = 'tok',
    tracing = true,
    captureNetworkHeaders = true,
    storageReady,
  }: {
    token?: string
    tracing?: boolean
    captureNetworkHeaders?: boolean
    storageReady?: Promise<void>
  } = {}): PostHog =>
    new PostHog(token, {
      customStorage: {
        getItem: async () => {
          await storageReady
          return null
        },
        setItem: async () => {},
      },
      enableSessionReplay: true,
      preloadFeatureFlags: false,
      flushInterval: 0,
      captureAppLifecycleEvents: false,
      addTracingHeaders: tracing ? ['api.example.com'] : undefined,
      sessionReplayConfig: { captureNetworkHeaders },
    })

  const sentDistinctId = async (): Promise<string | null> => {
    baseFetch.mockClear()
    await globalThis.fetch(API_URL)
    return new Headers(baseFetch.mock.calls[0][1]?.headers).get('X-POSTHOG-DISTINCT-ID')
  }

  it.each([
    ['no client replaces it', undefined],
    ['the next client has no tracing headers', { tracing: false, captureNetworkHeaders: false }],
    ['the next client only captures the network', { tracing: false }],
  ])('sends no identity when %s', async (_label, next) => {
    const first = createClient()
    await first.ready()
    first.identify('user-a')
    expect(await sentDistinctId()).toBe('user-a')
    await first.shutdown()

    const second = next && createClient(next)
    await second?.ready()
    expect(await sentDistinctId()).toBeNull()
    await second?.shutdown()
    expect(globalThis.fetch).toBe(baseFetch)
  })

  it('sends no identity when another library wrapped fetch before the shutdown', async () => {
    const client = createClient()
    await client.ready()
    client.identify('user-a')
    const patched = globalThis.fetch
    globalThis.fetch = (input, init) => patched(input, init)
    await client.shutdown()
    expect(await sentDistinctId()).toBeNull()
  })

  describe('while the app has locked fetch', () => {
    const setWritable = (writable: boolean): void => {
      Object.defineProperty(globalThis, 'fetch', { value: globalThis.fetch, writable, configurable: true })
    }

    afterEach(() => setWritable(true))

    it.each([
      ['', false],
      [' and network capture wraps fetch too', true],
    ])('shuts every client down and sends no identity%s', async (_label, captureNetworkHeaders) => {
      const client = createClient({ captureNetworkHeaders })
      await client.ready()
      client.identify('user-a')
      setWritable(false)
      await client.shutdown()
      expect(await sentDistinctId()).toBeNull()

      const next = createClient({ tracing: false, captureNetworkHeaders: false })
      await next.ready()
      await next.shutdown()
    })

    it('shuts the newest of two clients with the headers down, then the other one', async () => {
      const first = createClient()
      await first.ready()
      first.identify('user-a')
      const second = createClient()
      await second.ready()
      second.identify('user-b')
      setWritable(false)
      await second.shutdown()
      expect(await sentDistinctId()).toBeNull()
      await first.shutdown()
      expect(await sentDistinctId()).toBeNull()
    })
  })

  it('leaves no fetch layers behind when clients are replaced', async () => {
    for (let i = 0; i < 3; i++) {
      const client = createClient()
      await client.ready()
      expect(globalThis.fetch).not.toBe(baseFetch)
      await client.shutdown()
      expect(globalThis.fetch).toBe(baseFetch)
    }
  })

  it('leaves no fetch layers behind when network capture wrapped the tracing patch', async () => {
    const nativeOwner = createClient({ token: 'other', tracing: false, captureNetworkHeaders: false })
    await nativeOwner.ready()
    await nativeOwner.startSessionRecording()
    const client = createClient()
    await client.ready()
    const tracingOnly = globalThis.fetch
    await nativeOwner.shutdown()
    await client.startSessionRecording()
    expect(globalThis.fetch).not.toBe(tracingOnly)

    await client.shutdown()
    expect(globalThis.fetch).toBe(baseFetch)
  })

  describe('while another client of the project keeps network capture', () => {
    it.each([
      ['first', 'both add tracing headers', true, false],
      ['last', 'both add tracing headers', true, false],
      ['first', 'capture covers the tracing patch', false, true],
      ['last', 'capture covers the tracing patch', false, true],
      ['first', 'both add them and capture is between', true, true],
      ['last', 'both add them and capture is between', true, true],
    ])(
      'restores fetch when the client with the headers shuts down %s, %s',
      async (order, _label, bothTrace, covered) => {
        const nativeOwner = covered
          ? createClient({ token: 'other', tracing: false, captureNetworkHeaders: false })
          : undefined
        await nativeOwner?.ready()
        await nativeOwner?.startSessionRecording()
        const first = createClient()
        await first.ready()
        first.identify('user-a')
        await nativeOwner?.shutdown()
        await first.startSessionRecording()
        const second = createClient({ tracing: bothTrace })
        await second.ready()
        await second.startSessionRecording()
        second.identify('user-b')
        expect(await sentDistinctId()).toBe(bothTrace ? 'user-b' : 'user-a')

        const [leaves, stays] = order === 'first' ? [first, second] : [second, first]
        await leaves.shutdown()
        expect(globalThis.fetch).not.toBe(baseFetch)
        const left = stays === first ? 'user-a' : bothTrace ? 'user-b' : null
        expect(await sentDistinctId()).toBe(left)

        await stays.shutdown()
        expect(await sentDistinctId()).toBeNull()
        expect(globalThis.fetch).toBe(baseFetch)
      }
    )
  })

  it.each([
    ['', false],
    [' while capture is installed', true],
  ])('sends the identity of the newest client left%s', async (_label, captureNetworkHeaders) => {
    const add = async (user: string): Promise<PostHog> => {
      const client = createClient({ captureNetworkHeaders })
      await client.ready()
      client.identify(user)
      return client
    }
    const first = await add('user-a')
    const second = await add('user-b')
    const third = await add('user-c')
    const fourth = await add('user-d')
    await fourth.shutdown()
    expect(await sentDistinctId()).toBe('user-c')
    const patched = globalThis.fetch
    await second.shutdown()
    expect(globalThis.fetch).toBe(patched)
    expect(await sentDistinctId()).toBe('user-c')
    await third.shutdown()
    expect(await sentDistinctId()).toBe('user-a')
    await first.shutdown()
    expect(await sentDistinctId()).toBeNull()
    expect(globalThis.fetch).toBe(baseFetch)
  })

  it('keeps the next client in charge when the earlier one was shut down before its storage loaded', async () => {
    let loadStorage!: () => void
    const first = createClient({ storageReady: new Promise((resolve) => (loadStorage = resolve)) })
    const firstShutdown = first.shutdown()
    const second = createClient()
    await second.ready()
    second.identify('user-b')
    loadStorage()
    await first.ready()
    await firstShutdown

    expect(await sentDistinctId()).toBe('user-b')
    await second.shutdown()
    expect(globalThis.fetch).toBe(baseFetch)
  })
})
