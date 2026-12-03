import { AppState, Linking } from 'react-native'
import { PostHog } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { setupReplayV1ConfigFetch, waitForExpect } from './test-utils'

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '3.0.0',
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    setOptOut: vi.fn(async () => {}),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => false),
    identify: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
  },
}))

const replay = OptionalReactNativePlugin as unknown as { setup: vi.Mock }

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn(() => ({ remove: () => {} })) as any

describe('replay mask flags through native setup', () => {
  vi.useRealTimers()
  let posthog: PostHog

  beforeEach(() => {
    vi.clearAllMocks()
    setupReplayV1ConfigFetch()
  })

  afterEach(async () => {
    await posthog?.shutdown()
  })

  it.each([
    { maskAllTextInputs: true, maskAllImages: true },
    { maskAllTextInputs: true, maskAllImages: false },
    { maskAllTextInputs: false, maskAllImages: true },
    { maskAllTextInputs: false, maskAllImages: false },
  ])('forwards each mask flag to the plugin unchanged: %o', async (maskFlags) => {
    posthog = new PostHog('test-token', {
      persistence: 'memory',
      disableRemoteConfig: true,
      enableSessionReplay: true,
      flushInterval: 0,
      capturePushNotificationSubscriptions: false,
      capturePushNotificationOpened: false,
      errorTracking: { autocapture: false },
      sessionReplayConfig: maskFlags,
    })
    await posthog.ready()
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))

    const { sdkReplayConfig } = replay.setup.mock.calls[0][2].sessionReplay
    expect(sdkReplayConfig.maskAllTextInputs).toBe(maskFlags.maskAllTextInputs)
    expect(sdkReplayConfig.maskAllImages).toBe(maskFlags.maskAllImages)
  })
})
