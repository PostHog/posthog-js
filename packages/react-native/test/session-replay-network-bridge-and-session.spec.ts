import { AppState, Linking, Platform } from 'react-native'
import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHog, PostHogCustomStorage, PostHogSessionReplayConfig } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { waitForExpect } from './test-utils'

const stateListeners = vi.hoisted(() => new Set<(state: PostHogSessionReplayNetworkState) => void>())
const mockState = vi.hoisted(() => ({
  current: null as PostHogSessionReplayNetworkState | null,
}))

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
    getSessionReplayNetworkState: vi.fn(async () => mockState.current),
    addSessionReplayNetworkStateListener: vi.fn((listener: (state: PostHogSessionReplayNetworkState) => void) => {
      stateListeners.add(listener)
      return () => {
        stateListeners.delete(listener)
      }
    }),
  },
}))

type MutablePluginMock = {
  setup: ReturnType<typeof vi.fn>
  isReplayNetworkCaptureSupported?: ReturnType<typeof vi.fn>
  captureNetworkEvent?: ReturnType<typeof vi.fn>
  getSessionReplayNetworkState?: ReturnType<typeof vi.fn>
  addSessionReplayNetworkStateListener?: ReturnType<typeof vi.fn>
}

const pluginMock = OptionalReactNativePlugin as unknown as MutablePluginMock

const defaultIsReplayNetworkCaptureSupported = pluginMock.isReplayNetworkCaptureSupported!
const defaultCaptureNetworkEvent = pluginMock.captureNetworkEvent!
const defaultGetSessionReplayNetworkState = pluginMock.getSessionReplayNetworkState!
const defaultAddSessionReplayNetworkStateListener = pluginMock.addSessionReplayNetworkStateListener!

const TOKEN = 'test-token'
const HOST = 'https://us.i.posthog.com'

const ACTIVE_STATE: PostHogSessionReplayNetworkState = {
  replayActive: true,
  explicitlyStopped: false,
  replayActivationGeneration: 1,
  stopGeneration: 0,
  lifecycleGeneration: 1,
  remoteNetworkTimingEnabled: true,
  remoteRecordHeaders: true,
  remoteRecordBody: true,
}

const DEFAULT_REMOTE_CONFIG = {
  capturePerformance: { network_timing: true },
  sessionRecording: {
    endpoint: '/s/',
    networkPayloadCapture: { recordHeaders: true, recordBody: true },
  },
  hasFeatureFlags: false,
}

const pushNativeState = (state: PostHogSessionReplayNetworkState): void => {
  mockState.current = state
  for (const listener of stateListeners) {
    listener(state)
  }
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('React Native JS network capture session activity and native bridge guards', () => {
  const originalPlatform = Platform.OS
  const originalFetch = globalThis.fetch
  const originalXhr = globalThis.XMLHttpRequest
  const clients: PostHog[] = []

  const seedStorage = (remoteConfig: object = DEFAULT_REMOTE_CONFIG): PostHogCustomStorage => {
    const cache: Record<string, string> = {
      [`.posthog-rn-${TOKEN}.json`]: JSON.stringify({
        version: 'v1',
        content: { remote_config: remoteConfig },
      }),
    }
    return {
      getItem: async (key) => cache[key] ?? null,
      setItem: async (key, value) => {
        cache[key] = value
      },
    }
  }

  const installMockFetch = (remoteConfig: object = DEFAULT_REMOTE_CONFIG): ReturnType<typeof vi.fn> => {
    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/config')) {
        return new Response(JSON.stringify(remoteConfig), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    globalThis.fetch = baseFetch as unknown as typeof fetch
    return baseFetch
  }

  const createClient = async ({
    platform = 'ios',
    sessionReplayConfig,
    remoteConfig = DEFAULT_REMOTE_CONFIG,
    useFakeTimers = false,
  }: {
    platform?: 'ios' | 'android'
    sessionReplayConfig?: PostHogSessionReplayConfig
    remoteConfig?: object
    useFakeTimers?: boolean
  } = {}): Promise<{ client: PostHog; baseFetch: ReturnType<typeof vi.fn> }> => {
    Platform.OS = platform
    const baseFetch = installMockFetch(remoteConfig)
    const client = new PostHog(TOKEN, {
      host: HOST,
      customStorage: seedStorage(remoteConfig),
      enableSessionReplay: true,
      preloadFeatureFlags: false,
      flushInterval: 0,
      captureAppLifecycleEvents: false,
      capturePushNotificationSubscriptions: false,
      capturePushNotificationOpened: false,
      errorTracking: { autocapture: false },
      sessionReplayConfig,
    })
    clients.push(client)
    await client.ready()
    if (useFakeTimers) {
      await vi.advanceTimersByTimeAsync(0)
      expect(pluginMock.setup).toHaveBeenCalledTimes(1)
    } else {
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(1))
    }
    return { client, baseFetch }
  }

  beforeEach(() => {
    Platform.OS = originalPlatform
    mockState.current = null
    stateListeners.clear()
    pluginMock.isReplayNetworkCaptureSupported = defaultIsReplayNetworkCaptureSupported
    pluginMock.captureNetworkEvent = defaultCaptureNetworkEvent
    pluginMock.getSessionReplayNetworkState = defaultGetSessionReplayNetworkState
    pluginMock.addSessionReplayNetworkStateListener = defaultAddSessionReplayNetworkStateListener
    defaultIsReplayNetworkCaptureSupported.mockReturnValue(true)
    vi.clearAllMocks()
  })

  afterEach(async () => {
    vi.useRealTimers()
    while (clients.length > 0) {
      const client = clients.pop()
      await client?.shutdown()
    }
    Platform.OS = originalPlatform
    globalThis.fetch = originalFetch
    globalThis.XMLHttpRequest = originalXhr
  })

  describe('passive session ID reads (#5)', () => {
    it('does not keep a polling session alive across 12 polls spaced 10 minutes apart and still tags active sessionId', async () => {
      vi.useFakeTimers()
      try {
        vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'))

        const { client: captureOnClient } = await createClient({
          sessionReplayConfig: { captureNetworkHeaders: true },
          useFakeTimers: true,
        })
        pushNativeState(ACTIVE_STATE)

        const initialSessionId = captureOnClient.getSessionId()
        expect(initialSessionId).toBeTruthy()

        // A normal request while the session is active tags the active sessionId on the emitted record.
        await fetch('https://api.example.com/active-check', {
          headers: { 'Content-Type': 'application/json' },
        })
        await vi.advanceTimersByTimeAsync(0)

        expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1)
        const [, , firstMeta] = defaultCaptureNetworkEvent.mock.calls[0]
        expect(firstMeta.sessionId).toBe(initialSessionId)

        // 12 background polls spaced 10 minutes apart (2 hours total > 30 minute session timeout).
        for (let i = 0; i < 12; i++) {
          await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
          await fetch(`https://api.example.com/poll/${i}`, {
            headers: { 'Content-Type': 'application/json' },
          })
          await vi.advanceTimersByTimeAsync(0)
        }

        // All 12 polls were captured without resetting session activity, so getSessionId() rotates.
        expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(13)
        const rotatedSessionId = captureOnClient.getSessionId()
        expect(rotatedSessionId).toBeTruthy()
        expect(rotatedSessionId).not.toBe(initialSessionId)

        await captureOnClient.shutdown()
        clients.pop()
        pluginMock.setup.mockClear()

        // Matches baseline behavior when JS network capture is off.
        vi.setSystemTime(new Date('2026-06-02T00:00:00.000Z'))
        const { client: captureOffClient } = await createClient({
          sessionReplayConfig: { captureNetworkHeaders: false, captureNetworkBodies: false },
          useFakeTimers: true,
        })
        const baselineInitialSessionId = captureOffClient.getSessionId()
        expect(baselineInitialSessionId).toBeTruthy()

        for (let i = 0; i < 12; i++) {
          await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
          await fetch(`https://api.example.com/baseline-poll/${i}`)
          await vi.advanceTimersByTimeAsync(0)
        }

        const baselineRotatedSessionId = captureOffClient.getSessionId()
        expect(baselineRotatedSessionId).toBeTruthy()
        expect(baselineRotatedSessionId).not.toBe(baselineInitialSessionId)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('native plugin network bridge capability guards (#7)', () => {
    it('warns once, keeps native captureNetworkTelemetry: true, and does not patch fetch when old plugin lacks captureNetworkEvent without a mask callback', async () => {
      delete pluginMock.captureNetworkEvent
      delete pluginMock.getSessionReplayNetworkState
      delete pluginMock.isReplayNetworkCaptureSupported
      delete pluginMock.addSessionReplayNetworkStateListener

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { baseFetch } = await createClient({
          sessionReplayConfig: { captureNetworkHeaders: true },
        })

        expect(warnSpy).toHaveBeenCalledTimes(1)
        expect(warnSpy.mock.calls[0][0]).toContain('@posthog/react-native-plugin')
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(true)
        expect(globalThis.fetch).toBe(baseFetch)
      } finally {
        warnSpy.mockRestore()
      }
    })

    it('warns once, keeps captureNetworkTelemetry: false, and does not patch fetch when old plugin lacks captureNetworkEvent with maskCapturedNetworkRequest', async () => {
      delete pluginMock.captureNetworkEvent
      delete pluginMock.getSessionReplayNetworkState
      delete pluginMock.isReplayNetworkCaptureSupported
      delete pluginMock.addSessionReplayNetworkStateListener

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { baseFetch } = await createClient({
          sessionReplayConfig: {
            maskCapturedNetworkRequest: (req) => req,
          },
        })

        expect(warnSpy).toHaveBeenCalledTimes(1)
        expect(warnSpy.mock.calls[0][0]).toContain('maskCapturedNetworkRequest')
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
        expect(globalThis.fetch).toBe(baseFetch)
      } finally {
        warnSpy.mockRestore()
      }
    })

    it('handles OTA mismatch (wrapper methods present, isReplayNetworkCaptureSupported returns false) with and without mask callback', async () => {
      defaultIsReplayNetworkCaptureSupported.mockReturnValue(false)

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        // Without mask callback: warns once, keeps native timing enabled, does not patch fetch.
        const { client: clientWithoutMask, baseFetch: fetchWithoutMask } = await createClient({
          sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        })

        expect(warnSpy).toHaveBeenCalledTimes(1)
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(true)
        expect(globalThis.fetch).toBe(fetchWithoutMask)

        await clientWithoutMask.shutdown()
        clients.pop()
        pluginMock.setup.mockClear()
        warnSpy.mockClear()

        // With mask callback: warns once, disables native timing so callback is never bypassed, does not patch fetch.
        const { baseFetch: fetchWithMask } = await createClient({
          sessionReplayConfig: {
            captureNetworkHeaders: true,
            maskCapturedNetworkRequest: (req) => (req.url.includes('/secret') ? null : req),
          },
        })

        expect(warnSpy).toHaveBeenCalledTimes(1)
        expect(warnSpy.mock.calls[0][0]).toContain('maskCapturedNetworkRequest')
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
        expect(globalThis.fetch).toBe(fetchWithMask)
      } finally {
        warnSpy.mockRestore()
      }
    })

    it('respects explicit captureNetworkTelemetry: false and warns once on an old plugin', async () => {
      delete pluginMock.captureNetworkEvent
      delete pluginMock.getSessionReplayNetworkState
      delete pluginMock.isReplayNetworkCaptureSupported
      delete pluginMock.addSessionReplayNetworkStateListener

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { baseFetch } = await createClient({
          sessionReplayConfig: {
            captureNetworkHeaders: true,
            captureNetworkTelemetry: false,
          },
        })

        expect(warnSpy).toHaveBeenCalledTimes(1)
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
        expect(globalThis.fetch).toBe(baseFetch)
      } finally {
        warnSpy.mockRestore()
      }
    })

    it('enables JS ownership without warning when plugin has captureNetworkEvent & getSessionReplayNetworkState without isReplayNetworkCaptureSupported', async () => {
      delete pluginMock.isReplayNetworkCaptureSupported

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { baseFetch } = await createClient({
          sessionReplayConfig: { captureNetworkHeaders: true },
        })
        pushNativeState(ACTIVE_STATE)

        expect(warnSpy).not.toHaveBeenCalled()
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
        expect(globalThis.fetch).not.toBe(baseFetch)

        await fetch('https://api.example.com/supported', {
          headers: { 'Content-Type': 'application/json' },
        })
        await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))
      } finally {
        warnSpy.mockRestore()
      }
    })
  })
})
