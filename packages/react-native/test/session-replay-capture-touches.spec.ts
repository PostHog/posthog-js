import { AppState, Linking } from 'react-native'
import { PostHog, PostHogSessionReplayConfig } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { setupReplayV1ConfigFetch, waitForExpect } from './test-utils'

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '3.0.0',
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => false),
    identify: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
    setOptOut: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    getSessionReplayDebugProperties: vi.fn(async () => ({})),
  },
}))

const replay = OptionalReactNativePlugin as unknown as { setup: vi.Mock }

// Push or native error tracking would bring native up with replay off before the config arrives.
const replayOnlyOptions = {
  capturePushNotificationSubscriptions: false,
  capturePushNotificationOpened: false,
  errorTracking: { autocapture: false },
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('replay touch configuration through native setup', () => {
  vi.useRealTimers()
  let posthog: PostHog

  beforeEach(() => {
    vi.clearAllMocks()
    setupReplayV1ConfigFetch()
  })

  afterEach(async () => {
    await posthog?.shutdown()
  })

  it.each([undefined, true, false])(
    'forwards captureTouches=%s without disabling replay or masking',
    async (captureTouches) => {
      posthog = new PostHog('test-token', {
        persistence: 'memory',
        enableSessionReplay: true,
        flushInterval: 0,
        ...replayOnlyOptions,
        sessionReplayConfig: captureTouches === undefined ? undefined : { captureTouches },
      })
      await posthog.ready()
      await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))

      const config = replay.setup.mock.calls[0][2]
      const sdkReplayConfig = config.sessionReplay.sdkReplayConfig
      expect(sdkReplayConfig).toMatchObject({
        captureTouches: captureTouches ?? true,
        maskAllTextInputs: true,
        maskAllImages: true,
        throttleDelayMs: 1000,
      })
      expect(config.sessionReplay.enabled).toBe(true)
      expect(OptionalReactNativePlugin.stopRecording).not.toHaveBeenCalled()
    }
  )

  it('does not reconfigure touch capture when recording restarts', async () => {
    const sessionReplayConfig: PostHogSessionReplayConfig = { captureTouches: false }
    posthog = new PostHog('test-token', {
      persistence: 'memory',
      enableSessionReplay: true,
      flushInterval: 0,
      ...replayOnlyOptions,
      sessionReplayConfig,
    })
    await posthog.ready()
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))

    sessionReplayConfig.captureTouches = true
    await posthog.stopSessionRecording()
    await posthog.startSessionRecording()

    expect(replay.setup).toHaveBeenCalledTimes(1)
    const config = replay.setup.mock.calls[0][2]
    expect(config.sessionReplay.sdkReplayConfig.captureTouches).toBe(false)
  })
})

describe('replay touch configuration before recording starts', () => {
  vi.useRealTimers()
  let posthog: PostHog

  afterEach(async () => {
    await posthog?.shutdown()
  })

  it('configures touch capture when native error tracking initializes the plugin first', async () => {
    vi.clearAllMocks()
    posthog = new PostHog('test-token', {
      persistence: 'memory',
      enableSessionReplay: false,
      errorTracking: { autocapture: { nativeCrashes: true } },
      flushInterval: 0,
      sessionReplayConfig: { captureTouches: false },
    })
    await posthog.ready()
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))

    expect(replay.setup.mock.calls[0][2].sessionReplay).toMatchObject({
      enabled: false,
      sdkReplayConfig: { captureTouches: false },
    })

    await posthog.startSessionRecording()
    expect(replay.setup).toHaveBeenCalledTimes(1)
    expect(OptionalReactNativePlugin.startRecording).toHaveBeenCalledWith(true)
  })
})
