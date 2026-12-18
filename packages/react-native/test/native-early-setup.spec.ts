import { PostHog, PostHogCustomStorage, PostHogOptions } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { Linking, AppState } from 'react-native'
import { waitForExpect } from './test-utils'

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '3.1.0',
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    setOptOut: vi.fn(async () => {}),
    isNativeSetUp: vi.fn(async () => false),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => false),
    identify: vi.fn(async () => {}),
    setAppLanguage: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
    getSessionReplayDebugProperties: vi.fn(async () => ({})),
  },
}))

const native = OptionalReactNativePlugin as unknown as Record<
  'setup' | 'setOptOut' | 'isNativeSetUp' | 'identify' | 'reset',
  vi.Mock
>

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn(() => ({ remove: () => {} })) as any

const pushOff = { capturePushNotificationSubscriptions: false, capturePushNotificationOpened: false }

describe('native set up before JS', () => {
  vi.useRealTimers()

  let clients: PostHog[] = []
  let cache: { [key: string]: string }
  let storage: PostHogCustomStorage
  let syncStorage: PostHogCustomStorage

  const newClient = async (options?: PostHogOptions): Promise<PostHog> => {
    const client = new PostHog('test-token', { customStorage: storage, flushInterval: 0, ...pushOff, ...options })
    clients.push(client)
    await client.ready()
    return client
  }

  beforeEach(() => {
    for (const mock of Object.values(native)) {
      mock.mockClear()
    }
    native.isNativeSetUp.mockResolvedValue(true)
    ;(globalThis as any).window.fetch = vi.fn(async () => ({ status: 200, json: () => Promise.resolve({}) }))
    cache = {}
    storage = {
      getItem: async (key) => cache[key] || null,
      setItem: async (key, value) => {
        cache[key] = value
      },
    }
    syncStorage = {
      getItem: (key) => cache[key] || null,
      setItem: (key, value) => {
        cache[key] = value
      },
    }
  })

  afterEach(async () => {
    await Promise.all(clients.map((c) => c.shutdown()))
    clients = []
  })

  it('sets native up', async () => {
    const client = await newClient()

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    expect(native.setup.mock.calls[0][1]).toMatchObject({ distinctId: client.getDistinctId(), optOut: false })
  })

  it('skips the native flag preload when nothing needs native flags', async () => {
    await newClient()

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    expect(native.setup.mock.calls[0][1]).toMatchObject({ preloadFeatureFlags: false })
  })

  it('sets native up opted out', async () => {
    await newClient({ defaultOptIn: false })

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    expect(native.setup.mock.calls[0][1]).toMatchObject({ optOut: true })
    expect(native.setOptOut).toHaveBeenCalledWith(true)
  })

  it.each([
    [{}, true],
    [{ persistence: 'memory', defaultOptIn: false } as PostHogOptions, false],
    [{ persistence: 'memory' } as PostHogOptions, true],
  ])('tells native whether to keep an opt-in for the next launch (%o)', async (options, persistOptIn) => {
    await newClient(options)

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    expect(native.setup.mock.calls[0][1]).toMatchObject({ persistOptIn })
  })

  it('sets native up with sync storage', async () => {
    await newClient({ customStorage: syncStorage })

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
  })

  it('sends identify, reset and opt-out to native', async () => {
    const client = await newClient()
    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalled())

    client.identify('user')
    await waitForExpect(200, () => expect(native.identify).toHaveBeenCalledWith('user', expect.any(String)))
    client.reset()
    await waitForExpect(200, () => expect(native.reset).toHaveBeenCalled())
    await client.optOut()
    await waitForExpect(200, () => expect(native.setOptOut).toHaveBeenLastCalledWith(true))
  })

  it('sends an opt-out issued before shutdown while isNativeSetUp is still in flight', async () => {
    let resolveProbe!: (value: boolean) => void
    native.isNativeSetUp.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveProbe = resolve
        })
    )
    const client = await newClient()
    const optedOut = client.optOut()
    const shutdown = client.shutdown()
    resolveProbe(true)
    await Promise.all([optedOut, shutdown])

    await waitForExpect(200, () => expect(native.setOptOut).toHaveBeenCalledWith(true))
  })

  it('sends a reset() issued right after ready() while isNativeSetUp is still in flight', async () => {
    native.isNativeSetUp.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 10))
    )
    const client = await newClient()
    client.reset()

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    await waitForExpect(200, () => expect(native.reset).toHaveBeenCalledTimes(1))
  })

  it('opts native out from a disabled client', async () => {
    await newClient({ disabled: true })

    await waitForExpect(200, () => expect(native.setOptOut).toHaveBeenCalledWith(true))
    expect(native.setup).not.toHaveBeenCalled()
  })

  it('sends an opt-out to native another project took first', async () => {
    native.isNativeSetUp.mockResolvedValue(false)
    const other = new PostHog('other-token', {
      customStorage: storage,
      flushInterval: 0,
      capturePushNotificationSubscriptions: true,
    })
    clients.push(other)
    await other.ready()
    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    native.isNativeSetUp.mockResolvedValue(true)
    native.setOptOut.mockClear()

    const client = await newClient()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await client.optOut()

    await waitForExpect(200, () => expect(native.setOptOut).toHaveBeenCalledWith(true))
    expect(native.setup).toHaveBeenCalledTimes(1)
  })

  it('leaves native alone when isNativeSetUp rejects', async () => {
    native.isNativeSetUp.mockRejectedValue(new Error('bridge gone'))

    await newClient()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(native.setup).not.toHaveBeenCalled()
  })

  it('leaves native alone when the native build lacks isNativeSetUp', async () => {
    const isNativeSetUp = native.isNativeSetUp
    delete (OptionalReactNativePlugin as any).isNativeSetUp
    try {
      await newClient()
      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      ;(OptionalReactNativePlugin as any).isNativeSetUp = isNativeSetUp
    }

    expect(native.setup).not.toHaveBeenCalled()
  })

  it("doesn't adopt native for another project once one owns it", async () => {
    await newClient()
    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))

    const other = new PostHog('other-token', { customStorage: storage, flushInterval: 0, ...pushOff })
    clients.push(other)
    await other.ready()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(native.setup).toHaveBeenCalledTimes(1)
  })

  describe('with native set up by a primary JS client', () => {
    let pluginSetUp: boolean

    beforeEach(() => {
      pluginSetUp = false
      // Native answers only for the project it was set up for.
      native.isNativeSetUp.mockImplementation(
        async (projectToken: string) => pluginSetUp && projectToken === 'phc_primary'
      )
      native.setup.mockImplementation(async () => {
        pluginSetUp = true
      })
    })

    afterEach(() => {
      native.setup.mockImplementation(async () => {})
    })

    const startPrimary = async (): Promise<void> => {
      const primary = new PostHog('phc_primary', { customStorage: storage, flushInterval: 0 })
      clients.push(primary)
      await primary.ready()
      await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
      native.setOptOut.mockClear()
    }

    it('asks native about the client project', async () => {
      await startPrimary()

      const secondary = new PostHog('phc_secondary', { customStorage: storage, flushInterval: 0, ...pushOff })
      clients.push(secondary)
      await secondary.ready()

      await waitForExpect(200, () =>
        expect(native.isNativeSetUp).toHaveBeenCalledWith('phc_secondary', expect.stringContaining('posthog.com'))
      )
    })

    it("doesn't opt the primary out from another project's disabled client", async () => {
      await startPrimary()

      const secondary = new PostHog('phc_secondary', { customStorage: storage, flushInterval: 0, disabled: true })
      clients.push(secondary)
      await secondary.ready()
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(native.setOptOut).not.toHaveBeenCalledWith(true)
    })

    it("doesn't opt the primary out from another project's optOut()", async () => {
      await startPrimary()

      const secondary = new PostHog('phc_secondary', { customStorage: storage, flushInterval: 0, ...pushOff })
      clients.push(secondary)
      await secondary.ready()
      await new Promise((resolve) => setTimeout(resolve, 30))
      await secondary.optOut()
      await new Promise((resolve) => setTimeout(resolve, 30))

      expect(native.setOptOut).not.toHaveBeenCalledWith(true)
    })

    it("doesn't opt the primary out from a disabled client for the same project", async () => {
      await startPrimary()

      const duplicate = new PostHog('phc_primary', { customStorage: storage, flushInterval: 0, disabled: true })
      clients.push(duplicate)
      await duplicate.ready()
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(native.setOptOut).not.toHaveBeenCalledWith(true)
    })
  })

  it('calls native setup once with default push options', async () => {
    const client = new PostHog('test-token', { customStorage: storage, flushInterval: 0 })
    clients.push(client)
    await client.ready()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(native.setup).toHaveBeenCalledTimes(1)
  })

  it('leaves native alone when it is not set up', async () => {
    native.isNativeSetUp.mockResolvedValue(false)

    await newClient()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(native.setup).not.toHaveBeenCalled()
  })
})
