import { AppState, Linking, Platform } from 'react-native'
import { PostHog, PostHogCustomStorage, PostHogSessionReplayConfig } from '../src'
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

const TOKEN = 'test-token'
const DISABLED_BY_REMOTE_LOG = 'captureNetworkTelemetry disabled by remote config'

const replayOnlyOptions = {
  capturePushNotificationSubscriptions: false,
  capturePushNotificationOpened: false,
  errorTracking: { autocapture: false },
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('replay network timing through native setup', () => {
  vi.useRealTimers()
  const originalPlatform = Platform.OS
  let posthog: PostHog

  beforeEach(() => {
    Platform.OS = originalPlatform
    vi.clearAllMocks()
    setupReplayV1ConfigFetch()
  })

  afterEach(async () => {
    await posthog?.shutdown()
    Platform.OS = originalPlatform
  })

  const seedStorage = (remoteConfig: object | undefined): PostHogCustomStorage => {
    const cache: Record<string, string> = {}
    if (remoteConfig !== undefined) {
      cache[`.posthog-rn-${TOKEN}.json`] = JSON.stringify({ version: 'v1', content: { remote_config: remoteConfig } })
    }
    return {
      getItem: async (key) => cache[key] ?? null,
      setItem: async (key, value) => {
        cache[key] = value
      },
    }
  }

  const setupReplay = async (
    platform: 'android' | 'ios',
    remoteConfig: object | undefined,
    sessionReplayConfig?: PostHogSessionReplayConfig
  ): Promise<{ sdkReplayConfig: any; infoLogs: string[] }> => {
    Platform.OS = platform
    posthog = new PostHog(TOKEN, {
      customStorage: seedStorage(remoteConfig),
      enableSessionReplay: true,
      flushInterval: 0,
      ...replayOnlyOptions,
      sessionReplayConfig,
    })
    const infoLogs: string[] = []
    vi.spyOn((posthog as any)._logger, 'info').mockImplementation((...args: unknown[]) => {
      infoLogs.push(args.map(String).join(' '))
    })
    await posthog.ready()
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
    return { sdkReplayConfig: replay.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig, infoLogs }
  }

  describe('android', () => {
    it.each([
      ['no cached config', undefined],
      ['capturePerformance false', { capturePerformance: false }],
      ['network_timing false', { capturePerformance: { network_timing: false } }],
      ['network_timing true', { capturePerformance: { network_timing: true } }],
      ['empty capturePerformance', { capturePerformance: {} }],
    ])('sends the local default (true) with %s', async (_name, remoteConfig) => {
      const { sdkReplayConfig } = await setupReplay('android', remoteConfig)
      expect(sdkReplayConfig.captureNetworkTelemetry).toBe(true)
    })

    it('sends false when the local option is false even if remote enables it', async () => {
      const { sdkReplayConfig } = await setupReplay(
        'android',
        { capturePerformance: { network_timing: true } },
        { captureNetworkTelemetry: false }
      )
      expect(sdkReplayConfig.captureNetworkTelemetry).toBe(false)
    })

    it('does not log a remote-config disable', async () => {
      const { infoLogs } = await setupReplay('android', { capturePerformance: { network_timing: false } })
      expect(infoLogs.some((line) => line.includes(DISABLED_BY_REMOTE_LOG))).toBe(false)
    })
  })

  describe('ios', () => {
    it.each([
      ['network_timing false', { capturePerformance: { network_timing: false } }, false],
      ['capturePerformance false', { capturePerformance: false }, false],
      ['network_timing true', { capturePerformance: { network_timing: true } }, true],
      ['capturePerformance true', { capturePerformance: true }, true],
      ['no cached config', undefined, true],
    ])('sends local AND cached remote with %s', async (_name, remoteConfig, expected) => {
      const { sdkReplayConfig } = await setupReplay('ios', remoteConfig)
      expect(sdkReplayConfig.captureNetworkTelemetry).toBe(expected)
    })

    it('sends false when the local option is false even if remote enables it', async () => {
      const { sdkReplayConfig } = await setupReplay(
        'ios',
        { capturePerformance: { network_timing: true } },
        { captureNetworkTelemetry: false }
      )
      expect(sdkReplayConfig.captureNetworkTelemetry).toBe(false)
    })

    it('logs the remote-config disable', async () => {
      const { infoLogs } = await setupReplay('ios', { capturePerformance: { network_timing: false } })
      expect(infoLogs.some((line) => line.includes(DISABLED_BY_REMOTE_LOG))).toBe(true)
    })
  })

  describe.each(['android', 'ios'] as const)('console log on %s', (platform) => {
    it.each([
      ['no cached config', undefined, true],
      [
        'consoleLogRecordingEnabled false',
        { sessionRecording: { endpoint: '/s/', consoleLogRecordingEnabled: false } },
        false,
      ],
      [
        'consoleLogRecordingEnabled true',
        { sessionRecording: { endpoint: '/s/', consoleLogRecordingEnabled: true } },
        true,
      ],
    ])('keeps captureLog local AND remote with %s', async (_name, remoteConfig, expected) => {
      const { sdkReplayConfig } = await setupReplay(platform, remoteConfig)
      expect(sdkReplayConfig.captureLog).toBe(expected)
    })
  })
})
