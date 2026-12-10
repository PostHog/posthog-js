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

  it('sets native up opted out', async () => {
    await newClient({ defaultOptIn: false })

    await waitForExpect(200, () => expect(native.setup).toHaveBeenCalledTimes(1))
    expect(native.setup.mock.calls[0][1]).toMatchObject({ optOut: true })
    expect(native.setOptOut).toHaveBeenCalledWith(true)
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

  it('leaves native alone when it is not set up', async () => {
    native.isNativeSetUp.mockResolvedValue(false)

    await newClient()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(native.setup).not.toHaveBeenCalled()
  })
})
