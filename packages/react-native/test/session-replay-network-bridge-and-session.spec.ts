import { AppState, Linking, Platform } from 'react-native'
import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHog, PostHogCustomStorage, PostHogPersistedProperty, PostHogSessionReplayConfig } from '../src'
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
    turnOffNetworkRecording: vi.fn(async () => true),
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
  startSession: ReturnType<typeof vi.fn>
  isEnabled: ReturnType<typeof vi.fn>
  startRecording: ReturnType<typeof vi.fn>
  stopRecording: ReturnType<typeof vi.fn>
  reset: ReturnType<typeof vi.fn>
  setOptOut: ReturnType<typeof vi.fn>
  isReplayNetworkCaptureSupported?: ReturnType<typeof vi.fn>
  captureNetworkEvent?: ReturnType<typeof vi.fn>
  getSessionReplayNetworkState?: ReturnType<typeof vi.fn>
  turnOffNetworkRecording?: ReturnType<typeof vi.fn>
  addSessionReplayNetworkStateListener?: ReturnType<typeof vi.fn>
}

const pluginMock = OptionalReactNativePlugin as unknown as MutablePluginMock

const defaultIsReplayNetworkCaptureSupported = pluginMock.isReplayNetworkCaptureSupported!
const defaultCaptureNetworkEvent = pluginMock.captureNetworkEvent!
const defaultGetSessionReplayNetworkState = pluginMock.getSessionReplayNetworkState!
const defaultTurnOffNetworkRecording = pluginMock.turnOffNetworkRecording!
const defaultAddSessionReplayNetworkStateListener = pluginMock.addSessionReplayNetworkStateListener!

const TOKEN = 'test-token'
const HOST = 'https://us.i.posthog.com'

const ACTIVE_STATE: PostHogSessionReplayNetworkState = {
  replayActive: true,
  explicitlyStopped: false,
  optedOut: false,
  replayActivationGeneration: 1,
  stopGeneration: 0,
  lifecycleGeneration: 0,
  headersDisableGeneration: 0,
  bodyDisableGeneration: 0,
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

  const seedStorage = (remoteConfig: object = DEFAULT_REMOTE_CONFIG, token: string = TOKEN): PostHogCustomStorage => {
    const cache: Record<string, string> = {
      [`.posthog-rn-${token}.json`]: JSON.stringify({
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
    disableRemoteFeatureFlags,
    useFakeTimers = false,
  }: {
    platform?: 'ios' | 'android'
    sessionReplayConfig?: PostHogSessionReplayConfig
    remoteConfig?: object
    disableRemoteFeatureFlags?: boolean
    useFakeTimers?: boolean
  } = {}): Promise<{ client: PostHog; baseFetch: ReturnType<typeof vi.fn> }> => {
    Platform.OS = platform
    const baseFetch = installMockFetch(remoteConfig)
    const client = new PostHog(TOKEN, {
      host: HOST,
      customStorage: seedStorage(remoteConfig),
      enableSessionReplay: true,
      preloadFeatureFlags: false,
      disableRemoteFeatureFlags,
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
    pluginMock.turnOffNetworkRecording = defaultTurnOffNetworkRecording
    pluginMock.addSessionReplayNetworkStateListener = defaultAddSessionReplayNetworkStateListener
    defaultIsReplayNetworkCaptureSupported.mockReturnValue(true)
    defaultGetSessionReplayNetworkState.mockImplementation(async () => mockState.current)
    defaultTurnOffNetworkRecording.mockImplementation(async () => true)
    pluginMock.stopRecording.mockImplementation(async () => {})
    pluginMock.startRecording.mockImplementation(async () => {})
    pluginMock.isEnabled.mockImplementation(async () => true)
    pluginMock.reset.mockImplementation(async () => {})
    pluginMock.setOptOut.mockImplementation(async () => {})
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
      delete pluginMock.turnOffNetworkRecording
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
      delete pluginMock.turnOffNetworkRecording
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
      delete pluginMock.turnOffNetworkRecording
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

  describe('network options that an app-owned native setup does not apply', () => {
    const countWarnings = async (
      setupResult: unknown,
      sessionReplayConfig: PostHogSessionReplayConfig,
      afterCreate?: (client: PostHog) => Promise<unknown>
    ): Promise<string[]> => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      pluginMock.setup.mockImplementation(async () => setupResult)
      try {
        const { client } = await createClient({ sessionReplayConfig })
        await waitForExpect(2000, () => expect(pluginMock.setOptOut).toHaveBeenCalled())
        await afterCreate?.(client)
        return warnSpy.mock.calls.map(([message]) => String(message))
      } finally {
        pluginMock.setup.mockImplementation(async () => {})
        warnSpy.mockRestore()
      }
    }

    it.each<[string, PostHogSessionReplayConfig]>([
      ['captureNetworkHeaders', { captureNetworkHeaders: true }],
      ['captureNetworkBodies', { captureNetworkBodies: true }],
      ['maskCapturedNetworkRequest', { maskCapturedNetworkRequest: (request) => request }],
    ])('warns once and names the native setting for %s', async (_name, config) => {
      const warnings = await countWarnings({ networkCaptureApplied: false }, config)
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('maskCapturedNetworkRequest')
      expect(warnings[0]).toContain('captureNetworkTelemetry = false')
    })

    it('does not warn again when setup runs a second time', async () => {
      let failFirstSetup!: (error: Error) => void
      pluginMock.setOptOut.mockImplementationOnce(() => new Promise((_resolve, reject) => (failFirstSetup = reject)))
      const warnings = await countWarnings(
        { networkCaptureApplied: false },
        { captureNetworkHeaders: true },
        (client) => {
          failFirstSetup(new Error('first setup fails'))
          return client.startSessionRecording()
        }
      )
      expect(pluginMock.setup.mock.calls.length).toBeGreaterThan(1)
      expect(warnings.filter((message) => message.includes('PostHogSDK.shared'))).toHaveLength(1)
    })

    it.each<[string, unknown, PostHogSessionReplayConfig]>([
      ['no network option is set', { networkCaptureApplied: false }, { captureNetworkHeaders: false }],
      ['native applied the options', { networkCaptureApplied: true }, { captureNetworkHeaders: true }],
      [
        'native runs for another project',
        { projectMismatch: true, recordsNetwork: true },
        { captureNetworkHeaders: true },
      ],
      ['native resolves null', null, { captureNetworkHeaders: true }],
      ['native resolves undefined', undefined, { captureNetworkHeaders: true }],
    ])('does not warn when %s', async (_name, setupResult, config) => {
      expect(await countWarnings(setupResult, config)).toEqual([])
    })
  })

  describe('native states that arrive out of order', () => {
    const OLDER_STATE = { ...ACTIVE_STATE, replayActive: false, replayActivationGeneration: 0 }

    const recordedNames = async (url: string): Promise<string[]> => {
      defaultCaptureNetworkEvent.mockClear()
      await (await fetch(url)).text()
      await new Promise((resolve) => setTimeout(resolve, 10))
      return defaultCaptureNetworkEvent.mock.calls.map(([item]) => item.name)
    }

    it('keeps a state pushed while an older one was on its way', async () => {
      const { client } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      await new Promise((resolve) => setTimeout(resolve, 10))
      defaultGetSessionReplayNetworkState.mockClear()
      defaultGetSessionReplayNetworkState.mockImplementationOnce(async () => {
        pushNativeState(ACTIVE_STATE)
        return OLDER_STATE
      })

      await client.reloadFeatureFlagsAsync()
      await waitForExpect(2000, () => expect(defaultGetSessionReplayNetworkState).toHaveBeenCalledTimes(2))
      expect(await recordedNames('https://api.example.com/latest')).toEqual(['https://api.example.com/latest'])
    })

    it('stops reading again while native keeps pushing states', async () => {
      const { client } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      await new Promise((resolve) => setTimeout(resolve, 10))
      defaultGetSessionReplayNetworkState.mockClear()
      defaultGetSessionReplayNetworkState.mockImplementation(async () => {
        pushNativeState(ACTIVE_STATE)
        return OLDER_STATE
      })

      await client.reloadFeatureFlagsAsync()
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(defaultGetSessionReplayNetworkState).toHaveBeenCalledTimes(3)
      expect(await recordedNames('https://api.example.com/latest')).toEqual(['https://api.example.com/latest'])
    })

    it('hands native the state and generations that the request started with', async () => {
      const { client } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      pushNativeState({
        ...ACTIVE_STATE,
        replayActivationGeneration: 4,
        stopGeneration: 2,
        lifecycleGeneration: 7,
        headersDisableGeneration: 1,
        bodyDisableGeneration: 3,
      })
      expect(await recordedNames('https://api.example.com/started')).toEqual(['https://api.example.com/started'])
      expect(defaultCaptureNetworkEvent.mock.calls[0][2]).toEqual({
        startMirrorState: 'active',
        startReplayActivationGeneration: 4,
        startStopGeneration: 2,
        startLifecycleGeneration: 7,
        startHeadersDisableGeneration: 1,
        startBodyDisableGeneration: 3,
        sessionId: client.getSessionId(),
      })
    })

    it('applies a read state when nothing was pushed meanwhile', async () => {
      const { client } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      pushNativeState(ACTIVE_STATE)
      await new Promise((resolve) => setTimeout(resolve, 10))
      mockState.current = OLDER_STATE

      await client.reloadFeatureFlagsAsync()
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(await recordedNames('https://api.example.com/inactive')).toEqual([])
    })
  })

  describe('network capture with a second client of the project', () => {
    const OTHER_TOKEN = 'other-project-token'
    const ITEM_URL = 'https://api.example.com/item'
    const PAYLOADS_OFF_CONFIG = {
      ...DEFAULT_REMOTE_CONFIG,
      sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: false, recordBody: false } },
    }

    const settle = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    const answerRequests = (path: string, answer: () => Response | Promise<Response>): void => {
      const inner = globalThis.fetch
      globalThis.fetch = (async (input: any, init: any) =>
        String(input).includes(path) ? answer() : inner(input, init)) as typeof fetch
    }
    const jsonResponse = (body: object, status = 200): Response =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

    const addClient = async ({
      token = TOKEN,
      captureNetworkHeaders = true,
      enableSessionReplay = true,
      storedConfig = DEFAULT_REMOTE_CONFIG,
      sessionReplayConfig = { captureNetworkHeaders },
    }: {
      token?: string
      captureNetworkHeaders?: boolean
      sessionReplayConfig?: PostHogSessionReplayConfig
      enableSessionReplay?: boolean
      storedConfig?: object
    } = {}): Promise<PostHog> => {
      const client = new PostHog(token, {
        host: HOST,
        customStorage: seedStorage(storedConfig, token),
        enableSessionReplay,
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
      await settle()
      return client
    }

    const shutDown = async (client: PostHog): Promise<void> => {
      clients.splice(clients.indexOf(client), 1)
      await client.shutdown()
      await settle()
    }

    const recordItems = async (): Promise<Array<{ item: any; sessionId: string }>> => {
      defaultCaptureNetworkEvent.mockClear()
      await (await fetch(ITEM_URL, { headers: { 'x-mark': '1' } })).text()
      await settle()
      return defaultCaptureNetworkEvent.mock.calls.map(([item, , meta]) => ({ item, sessionId: meta.sessionId }))
    }

    const expectCapturedBy = async (client: PostHog): Promise<void> => {
      expect(stateListeners.size).toBe(1)
      const sessionId = client.getSessionId()
      const records = await recordItems()
      expect(records).toHaveLength(1)
      expect(records[0].item).toMatchObject({ name: ITEM_URL, requestHeaders: { 'x-mark': '1' } })
      expect(records[0].sessionId).toBe(sessionId)
    }

    const expectNoCapture = async (): Promise<void> => {
      expect(stateListeners.size).toBe(0)
      expect(await recordItems()).toEqual([])
    }

    beforeEach(() => {
      mockState.current = ACTIVE_STATE
    })

    it('ends with the last client, and does not return to one that was shut down', async () => {
      const { client: first } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      const second = await addClient()
      await shutDown(first)
      await expectCapturedBy(second)
      const startSession = (OptionalReactNativePlugin as any).startSession as ReturnType<typeof vi.fn>
      startSession.mockClear()
      await shutDown(second)
      await expectNoCapture()
      expect(startSession).not.toHaveBeenCalled()
    })

    it('does not return to a client of another project', async () => {
      Platform.OS = 'ios'
      installMockFetch()
      const first = await addClient({ enableSessionReplay: false })
      expect(stateListeners.size).toBe(1)
      const other = await addClient({ token: OTHER_TOKEN })
      await shutDown(other)
      await expectNoCapture()
      expect(first).toBeDefined()
    })

    it('keeps payloads off when the second client loaded the /config that turned them off', async () => {
      await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      await settle()
      const second = await addClient()
      answerRequests('/config', () => jsonResponse(PAYLOADS_OFF_CONFIG))
      await second.reloadRemoteConfigAsync()
      await shutDown(second)

      const records = await recordItems()
      expect(records).toHaveLength(1)
      expect(records[0].item.requestHeaders).toBeUndefined()
    })

    it('keeps payloads off for the second client when the first one loaded the /config that turned them off', async () => {
      const { client: first } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      let config = (): Response => jsonResponse(PAYLOADS_OFF_CONFIG)
      answerRequests('/config', () => config())
      await first.reloadRemoteConfigAsync()
      config = () => jsonResponse({}, 400)
      await addClient()

      const records = await recordItems()
      expect(records).toHaveLength(1)
      expect(records[0].item.requestHeaders).toBeUndefined()
    })

    it('lets native enable payloads that only a stored config had off', async () => {
      Platform.OS = 'ios'
      installMockFetch()
      answerRequests('/config', () => jsonResponse({}, 400))
      // A project that no other test here loaded a /config for.
      await expectCapturedBy(await addClient({ token: 'stored-config-only', storedConfig: PAYLOADS_OFF_CONFIG }))
    })

    it('ignores a failed /config load when /flags rewrote the cache meanwhile', async () => {
      const { client } = await createClient({ sessionReplayConfig: { captureNetworkHeaders: true } })
      await settle()
      let sessionRecording: unknown = false
      answerRequests('/flags', () => jsonResponse({ featureFlags: {}, flags: {}, sessionRecording } as object))
      await client.reloadFeatureFlagsAsync()

      let failConfig!: () => void
      const configRequested = new Promise<void>((requested) => {
        answerRequests('/config', () => {
          requested()
          return new Promise((resolve) => (failConfig = () => resolve(jsonResponse({}, 400))))
        })
      })
      const reload = client.reloadRemoteConfigAsync()
      await configRequested
      sessionRecording = { endpoint: '/s/' }
      await client.reloadFeatureFlagsAsync()
      failConfig()
      await reload
      await settle()

      pushNativeState(ACTIVE_STATE)
      await expectCapturedBy(client)
    })

    describe('with a mask callback, next to native network recording', () => {
      const MASKED_URL = 'https://api.example.com/masked'
      const MASK: PostHogSessionReplayConfig = {
        maskCapturedNetworkRequest: (item) => (item.url === MASKED_URL ? null : { ...item, url: `${item.url}?masked` }),
      }

      const startNativeRecording = async (): Promise<PostHog> => {
        const { client } = await createClient()
        await settle()
        expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(true)
        expect(stateListeners.size).toBe(0)
        return client
      }
      const addMaskClient = (enableSessionReplay = false): Promise<PostHog> =>
        addClient({ enableSessionReplay, sessionReplayConfig: MASK })
      const recordedNames = async (): Promise<string[]> => (await recordItems()).map(({ item }) => item.name)
      const expectOnlyNetworkSettingChanged = (): void => {
        expect(pluginMock.setup).toHaveBeenCalledTimes(1)
        expect(pluginMock.startRecording).not.toHaveBeenCalled()
        expect(pluginMock.stopRecording).not.toHaveBeenCalled()
      }

      it('turns that off and lets the callback see every request', async () => {
        await startNativeRecording()
        await addMaskClient()

        expect(defaultTurnOffNetworkRecording).toHaveBeenCalledTimes(1)
        expect(await recordedNames()).toEqual([`${ITEM_URL}?masked`])
        defaultCaptureNetworkEvent.mockClear()
        await (await fetch(MASKED_URL)).text()
        await settle()
        expect(defaultCaptureNetworkEvent).not.toHaveBeenCalled()
        expectOnlyNetworkSettingChanged()
      })

      it('does not record before native has turned that off, and asks once per client', async () => {
        let answer!: (isOff: boolean) => void
        defaultTurnOffNetworkRecording.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        await startNativeRecording()
        await addMaskClient()
        await expectNoCapture()

        answer(true)
        await settle()
        expect(await recordedNames()).toEqual([`${ITEM_URL}?masked`])
        await addMaskClient()
        expect(defaultTurnOffNetworkRecording).toHaveBeenCalledTimes(1)
        expect(await recordedNames()).toEqual([`${ITEM_URL}?masked`])
      })

      it('keeps the settings of the client that records when the new one waits to record', async () => {
        const first = await startNativeRecording()
        pluginMock.isEnabled.mockImplementation(() => new Promise(() => {}))
        const second = await addClient({ sessionReplayConfig: { ...MASK, captureNetworkHeaders: true } })
        expect((await recordItems()).map(({ item }) => [item.name, item.requestHeaders])).toEqual([
          [`${ITEM_URL}?masked`, undefined],
        ])
        expectOnlyNetworkSettingChanged()

        await shutDown(second)
        expect(await recordedNames()).toEqual([ITEM_URL])
        await shutDown(first)
      })

      it.each([
        ['warns when', ACTIVE_STATE, false, 1],
        ['does not warn when nothing records and', { ...ACTIVE_STATE, replayActive: false }, false, 0],
        ['does not warn for a client with replay on when', ACTIVE_STATE, true, 0],
      ])('%s the client that had it on is gone', async (_name, state, enableSessionReplay, warnings) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          await shutDown(await startNativeRecording())
          pluginMock.stopRecording.mockClear()
          if (enableSessionReplay) {
            pluginMock.isEnabled.mockImplementation(() => new Promise(() => {}))
          }
          mockState.current = state
          await addMaskClient(enableSessionReplay)
          expect(defaultTurnOffNetworkRecording).toHaveBeenCalledTimes(1)
          expect(await recordedNames()).toEqual(enableSessionReplay ? [`${ITEM_URL}?masked`] : [])
          expect(
            warnSpy.mock.calls.filter(([message]) => String(message).includes('Native network recording is off'))
          ).toHaveLength(warnings)
          expectOnlyNetworkSettingChanged()
        } finally {
          warnSpy.mockRestore()
        }
      })

      it('records once when two clients with a callback wait for native', async () => {
        const answers: Array<(isOff: boolean) => void> = []
        defaultTurnOffNetworkRecording.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
        await startNativeRecording()
        await addMaskClient()
        await addMaskClient()
        expect(answers).toHaveLength(2)
        for (const answer of answers) {
          answer(true)
          await settle()
        }
        expect(stateListeners.size).toBe(1)
        expect(await recordedNames()).toEqual([`${ITEM_URL}?masked`])
      })

      it('lets the callback see the requests of a recording that the first client starts again', async () => {
        const first = await startNativeRecording()
        await first.stopSessionRecording()
        await addMaskClient()
        mockState.current = { ...ACTIVE_STATE, replayActivationGeneration: 2, stopGeneration: 1 }
        await first.startSessionRecording()
        expect(pluginMock.setup).toHaveBeenCalledTimes(1)
        expect(await recordedNames()).toEqual([`${ITEM_URL}?masked`])
      })

      it('keeps recording for the first client when the new one shuts down before native answers', async () => {
        let answer!: (isOff: boolean) => void
        defaultTurnOffNetworkRecording.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        await startNativeRecording()
        await shutDown(await addMaskClient())
        answer(true)
        await settle()
        expect(await recordedNames()).toEqual([ITEM_URL])
      })

      it('ignores an answer from before a later setup() that turned native recording on again', async () => {
        let answer!: (isOff: boolean) => void
        defaultTurnOffNetworkRecording.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        await startNativeRecording()
        await shutDown(await addMaskClient())
        await addClient({ sessionReplayConfig: {} })
        expect(pluginMock.setup.mock.calls[1][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(true)

        answer(true)
        await settle()
        await expectNoCapture()
      })

      it.each<[string, () => void]>([
        ['the plugin lacks the method', () => delete pluginMock.turnOffNetworkRecording],
        ['native refuses', () => defaultTurnOffNetworkRecording.mockImplementation(async () => false)],
        [
          'the call rejects',
          () => defaultTurnOffNetworkRecording.mockImplementation(() => Promise.reject(new Error('bridge'))),
        ],
        [
          'the call throws',
          () =>
            defaultTurnOffNetworkRecording.mockImplementation(() => {
              throw new Error('bridge')
            }),
        ],
      ])('leaves native recording and warns once when %s', async (_name, breakNative) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          breakNative()
          await startNativeRecording()
          await addMaskClient()
          expect(warnSpy.mock.calls).toEqual([[expect.stringContaining("maskCapturedNetworkRequest doesn't apply")]])
          await expectNoCapture()
          expectOnlyNetworkSettingChanged()
        } finally {
          warnSpy.mockRestore()
        }
      })

      it.each<[string, boolean, number]>([
        ['warns that the callback does not apply to a client with replay off', false, 1],
        ['leaves it to setup() of a client with replay on', true, 0],
      ])('%s when the plugin lacks the JS bridge', async (_name, enableSessionReplay, warnings) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          delete pluginMock.captureNetworkEvent
          delete pluginMock.getSessionReplayNetworkState
          delete pluginMock.turnOffNetworkRecording
          delete pluginMock.isReplayNetworkCaptureSupported
          delete pluginMock.addSessionReplayNetworkStateListener
          await startNativeRecording()
          await addMaskClient(enableSessionReplay)
          expect(warnSpy.mock.calls.filter(([message]) => String(message).includes("doesn't apply"))).toHaveLength(
            warnings
          )
          expect(
            pluginMock.setup.mock.calls.map(
              ([, , config]) => config.sessionReplay.sdkReplayConfig.captureNetworkTelemetry
            )
          ).toEqual(enableSessionReplay ? [true, false] : [true])
        } finally {
          warnSpy.mockRestore()
        }
      })

      it('leaves native recording on for a client that has other network options', async () => {
        await startNativeRecording()
        await addClient({ enableSessionReplay: false })
        expect(defaultTurnOffNetworkRecording).not.toHaveBeenCalled()
        await expectNoCapture()
      })

      it('turns that off without JS capture for a client of another project', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          await startNativeRecording()
          await addClient({ token: OTHER_TOKEN, enableSessionReplay: false, sessionReplayConfig: MASK })
          expect(defaultTurnOffNetworkRecording).toHaveBeenCalledTimes(1)
          expect(warnSpy.mock.calls).toEqual([[expect.stringContaining('Native network recording is off')]])
          await expectNoCapture()
          expectOnlyNetworkSettingChanged()
        } finally {
          warnSpy.mockRestore()
        }
      })
    })
  })

  describe('mirror sync timeout, stop/reset/optOut holds, and multi-client ownership (#16, #17, #18, #20)', () => {
    it('bounds _syncNativeReplayNetworkState with NATIVE_CALL_TIMEOUT_MS and awaits hydration on start/stop/setup (#16)', async () => {
      vi.useFakeTimers()
      try {
        // 1. Hanging getSessionReplayNetworkState never stalls initializeNativePlugin or stopSessionRecording past timeout.
        defaultGetSessionReplayNetworkState.mockImplementation(() => new Promise(() => {}))
        const { client } = await createClient({
          sessionReplayConfig: { captureNetworkHeaders: true },
          useFakeTimers: true,
        })

        // Advance past NATIVE_CALL_TIMEOUT_MS so setup's awaited sync resolves cleanly on timeout.
        await vi.advanceTimersByTimeAsync(10_000)

        let stopResolved = false
        const stopPromise = client.stopSessionRecording().then(() => {
          stopResolved = true
        })
        await vi.advanceTimersByTimeAsync(9_000)
        expect(stopResolved).toBe(false)
        await vi.advanceTimersByTimeAsync(1_000)
        await stopPromise
        expect(stopResolved).toBe(true)

        // 2. When getSessionReplayNetworkState resolves with active state, await startSessionRecording() hydrates mirror before resolving.
        defaultGetSessionReplayNetworkState.mockImplementation(async () => ({
          ...ACTIVE_STATE,
          replayActivationGeneration: 2,
          stopGeneration: 1,
        }))
        await client.startSessionRecording()

        await fetch('https://api.example.com/hydrated-on-start', {
          headers: { 'Content-Type': 'application/json' },
        })
        await vi.advanceTimersByTimeAsync(0)

        expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1)
        expect(defaultCaptureNetworkEvent.mock.calls[0][0]).toMatchObject({
          name: 'https://api.example.com/hydrated-on-start',
          requestHeaders: { 'content-type': 'application/json' },
        })
      } finally {
        vi.useRealTimers()
      }
    })

    it('holds stale pushes on stop-from-unknown and reconciles mirror on failed stop (#17)', async () => {
      const { client } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
      })

      // 1. Stop from 'unknown' mirror: defer native stopRecording, push stale active state with arbitrary generations -> must be held!
      let resolveStop!: () => void
      pluginMock.stopRecording.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveStop = resolve
          })
      )
      const stopPromise = client.stopSessionRecording()

      pushNativeState({
        ...ACTIVE_STATE,
        stopGeneration: 5,
        lifecycleGeneration: 2,
        explicitlyStopped: false,
      })

      // Request during stop-from-unknown must be dropped.
      await fetch('https://api.example.com/during-unknown-stop')
      await new Promise((r) => setTimeout(r, 10))
      expect(defaultCaptureNetworkEvent).not.toHaveBeenCalled()

      // Native finishes stop and reports explicitlyStopped: true -> hold lifts cleanly.
      mockState.current = {
        ...ACTIVE_STATE,
        replayActive: false,
        explicitlyStopped: true,
        stopGeneration: 6,
        lifecycleGeneration: 2,
      }
      resolveStop()
      await stopPromise

      // 2. Restart to active, then fail stopRecording():
      // (a) When native state sync succeeds, mirror recovers active state.
      mockState.current = {
        ...ACTIVE_STATE,
        replayActivationGeneration: 2,
        stopGeneration: 6,
        lifecycleGeneration: 2,
      }
      await client.startSessionRecording()

      pluginMock.stopRecording.mockRejectedValueOnce(new Error('native stop failed'))
      await client.stopSessionRecording()

      await fetch('https://api.example.com/after-failed-stop-synced', {
        headers: { 'Content-Type': 'application/json' },
      })
      await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))
      expect(defaultCaptureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/after-failed-stop-synced',
        requestHeaders: { 'content-type': 'application/json' },
      })

      // (b) When native state sync ALSO fails (returns null), reconcileAfterFailedStop clears explicitlyStopped -> 'unknown'.
      defaultCaptureNetworkEvent.mockClear()
      pluginMock.stopRecording.mockRejectedValueOnce(new Error('native stop failed'))
      defaultGetSessionReplayNetworkState.mockResolvedValueOnce(null)
      await client.stopSessionRecording()

      // Because mirror reconciled to 'unknown' (not stuck in explicitlyStopped), a subsequent timing-only fetch is captured!
      await fetch('https://api.example.com/after-failed-stop-reconciled')
      await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))
      expect(defaultCaptureNetworkEvent.mock.calls[0][2]).toMatchObject({
        startMirrorState: 'unknown',
      })
    })

    it('holds stale native pushes across deferred reset() and optOut() until native settles (#18)', async () => {
      const { client } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      pushNativeState(ACTIVE_STATE)

      // 1. Deferred reset(): stale push with old lifecycleGeneration (0) must NOT re-activate mirror.
      let resolveReset!: () => void
      pluginMock.reset.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveReset = resolve
          })
      )
      client.reset()
      pushNativeState({ ...ACTIVE_STATE, lifecycleGeneration: 0 })

      await fetch('https://api.example.com/during-pending-reset')
      await new Promise((r) => setTimeout(r, 10))
      expect(defaultCaptureNetworkEvent).not.toHaveBeenCalled()

      // Native completes reset and returns lifecycleGeneration: 1 -> mirror syncs and captures again.
      await waitForExpect(2000, () => expect(pluginMock.reset).toHaveBeenCalledTimes(1))
      defaultGetSessionReplayNetworkState.mockClear()
      mockState.current = { ...ACTIVE_STATE, lifecycleGeneration: 1 }
      resolveReset()
      await waitForExpect(2000, () => expect(defaultGetSessionReplayNetworkState).toHaveBeenCalled())
      // Allow the resolved getSessionReplayNetworkState() promise to applyNativeState().
      await new Promise((r) => setTimeout(r, 10))

      client.getSessionId()
      await fetch('https://api.example.com/after-reset-synced', {
        headers: { 'Content-Type': 'application/json' },
      })
      await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))

      // 2. Deferred optOut(): stale push with old lifecycleGeneration (1) & optedOut: false must NOT revive mirror.
      defaultCaptureNetworkEvent.mockClear()
      let resolveOptOut!: () => void
      pluginMock.setOptOut.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveOptOut = resolve
          })
      )
      const optOutPromise = client.optOut()
      pushNativeState({ ...ACTIVE_STATE, lifecycleGeneration: 1, optedOut: false })

      await fetch('https://api.example.com/during-pending-optout')
      await new Promise((r) => setTimeout(r, 10))
      expect(defaultCaptureNetworkEvent).not.toHaveBeenCalled()

      mockState.current = {
        ...ACTIVE_STATE,
        replayActive: false,
        optedOut: true,
        lifecycleGeneration: 2,
      }
      resolveOptOut()
      await optOutPromise
    })

    it('keeps one capture on remount and prevents different-project clients from hijacking capture (#20)', async () => {
      const { client: firstClient, baseFetch } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      pushNativeState(ACTIVE_STATE)
      expect(stateListeners.size).toBe(1)

      // 1. Different-project second client MUST NOT hijack fetch/XHR or tear down firstClient's capture.
      const otherProjectClient = new PostHog('other-project-token', {
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      clients.push(otherProjectClient)
      await otherProjectClient.ready()

      expect(stateListeners.size).toBe(1)
      defaultCaptureNetworkEvent.mockClear()
      await fetch('https://api.example.com/still-first-client', {
        headers: { 'Content-Type': 'application/json' },
      })
      await waitForExpect(2000, () =>
        expect(
          defaultCaptureNetworkEvent.mock.calls.filter(
            ([item]) => item.name === 'https://api.example.com/still-first-client'
          )
        ).toHaveLength(1)
      )

      // 2. Same-project remount without shutting down firstClient keeps one capture (no double-emit).
      defaultCaptureNetworkEvent.mockClear()
      const remountedClient = new PostHog(TOKEN, {
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      clients.push(remountedClient)
      await remountedClient.ready()
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(2))

      expect(stateListeners.size).toBe(1)
      pushNativeState(ACTIVE_STATE)

      await fetch('https://api.example.com/after-remount', {
        headers: { 'Content-Type': 'application/json' },
      })
      await new Promise((r) => setTimeout(r, 20))
      expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1)

      // 3. Same-project remount with the network options off keeps capture for the live clients, without payloads.
      const noCaptureClient = new PostHog(TOKEN, {
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: false, captureNetworkBodies: false },
      })
      clients.push(noCaptureClient)
      await noCaptureClient.ready()
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(3))

      expect(stateListeners.size).toBe(1)
      expect(pluginMock.setup.mock.calls[2][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
      defaultCaptureNetworkEvent.mockClear()
      await fetch('https://api.example.com/without-options', { headers: { 'x-mark': '1' } })
      await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))
      expect(defaultCaptureNetworkEvent.mock.calls[0][0].requestHeaders).toBeUndefined()

      await Promise.all([firstClient, remountedClient, noCaptureClient].map((client) => client.shutdown()))
      expect(stateListeners.size).toBe(0)
      expect(globalThis.fetch).toBe(baseFetch)
    })

    it('does not wedge mirror at explicitlyStopped/Infinity when onRemoteSessionRecordingDisabled() or reset() runs during a failing stopSessionRecording() from unknown (#17, #18)', async () => {
      // Case 1: onRemoteSessionRecordingDisabled() runs while a failing stopSessionRecording() from 'unknown' is pending.
      const { client: client1 } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
      })

      let rejectStop1!: (err: Error) => void
      pluginMock.stopRecording.mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectStop1 = reject
          })
      )
      defaultGetSessionReplayNetworkState.mockResolvedValueOnce(null)

      const stopPromise1 = client1.stopSessionRecording()
      ;(client1 as any)._replayNetworkCapture.onRemoteSessionRecordingDisabled()

      await waitForExpect(2000, () => expect(pluginMock.stopRecording).toHaveBeenCalledTimes(1))
      rejectStop1(new Error('native stop failed'))
      await stopPromise1

      // Mirror must NOT be wedged at explicitlyStopped: true / Infinity; native active push revives capture.
      pushNativeState({
        ...ACTIVE_STATE,
        replayActivationGeneration: 2,
        stopGeneration: 0,
        lifecycleGeneration: 0,
      })

      await fetch('https://api.example.com/after-failed-stop-remote-disabled', {
        headers: { 'Content-Type': 'application/json' },
      })
      await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))
      expect(defaultCaptureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/after-failed-stop-remote-disabled',
        requestHeaders: { 'content-type': 'application/json' },
      })

      await client1.shutdown()
      clients.pop()
      pluginMock.setup.mockClear()
      defaultCaptureNetworkEvent.mockClear()
      mockState.current = null

      // Case 2: reset() runs while a failing stopSessionRecording() from 'unknown' is pending.
      const { client: client2 } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
      })

      let rejectStop2!: (err: Error) => void
      pluginMock.stopRecording.mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectStop2 = reject
          })
      )
      let resolveReset2!: () => void
      pluginMock.reset.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveReset2 = resolve
          })
      )

      const stopPromise2 = client2.stopSessionRecording()
      client2.reset()

      // Even if failed stop settles while reset is still pending and sync returns null,
      // reconcileAfterFailedStop must not break the reset hold, and once reset completes + native pushes active, capture works.
      defaultGetSessionReplayNetworkState.mockResolvedValueOnce(null)
      await waitForExpect(2000, () => expect(pluginMock.stopRecording).toHaveBeenCalledTimes(2))
      rejectStop2(new Error('native stop failed during reset'))
      await stopPromise2

      await waitForExpect(2000, () => expect(pluginMock.reset).toHaveBeenCalledTimes(1))
      mockState.current = {
        ...ACTIVE_STATE,
        replayActivationGeneration: 3,
        stopGeneration: 0,
        lifecycleGeneration: 1,
      }
      resolveReset2()
      await new Promise((r) => setTimeout(r, 20))

      pushNativeState({
        ...ACTIVE_STATE,
        replayActivationGeneration: 3,
        stopGeneration: 0,
        lifecycleGeneration: 1,
      })

      client2.getSessionId()
      await fetch('https://api.example.com/after-failed-stop-with-reset', {
        headers: { 'Content-Type': 'application/json' },
      })
      await waitForExpect(2000, () => expect(defaultCaptureNetworkEvent).toHaveBeenCalledTimes(1))
      expect(defaultCaptureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/after-failed-stop-with-reset',
        requestHeaders: { 'content-type': 'application/json' },
      })
    })

    it('keeps the capture of an earlier client with enableSessionReplay: false when a later client initializes native with captureNetworkHeaders: false (#20)', async () => {
      Platform.OS = 'ios'
      const baseFetch = installMockFetch()

      // Client A: enableSessionReplay: false, captureNetworkHeaders: true -> installs capture, and never sets native up.
      const clientA = new PostHog(TOKEN, {
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: false,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      clients.push(clientA)
      await clientA.ready()

      expect(pluginMock.setup).not.toHaveBeenCalled()
      expect(stateListeners.size).toBe(1)
      expect(globalThis.fetch).not.toBe(baseFetch)

      // Client B: same project, enableSessionReplay: true, captureNetworkHeaders: false -> initializes native
      // and takes over Client A's capture, so native must not record as well.
      const clientB = new PostHog(TOKEN, {
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: false, captureNetworkBodies: false },
      })
      clients.push(clientB)
      await clientB.ready()
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(1))

      expect(stateListeners.size).toBe(1)
      expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
    })

    it('preserves a single live capture controller across concurrent same-project construction (StrictMode double-mount race) (#30)', async () => {
      Platform.OS = 'ios'
      const baseFetch = installMockFetch()

      const makeOptions = () => ({
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: true },
      })

      // Construct two same-project clients synchronously without awaiting the first.
      const clientA = new PostHog(TOKEN, makeOptions())
      const clientB = new PostHog(TOKEN, makeOptions())
      clients.push(clientA, clientB)

      await Promise.all([clientA.ready(), clientB.ready()])
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(2))

      expect(stateListeners.size).toBe(1)
      expect(globalThis.fetch).not.toBe(baseFetch)

      pushNativeState(ACTIVE_STATE)
      defaultCaptureNetworkEvent.mockClear()

      await fetch('https://api.example.com/concurrent-same-project', {
        headers: { 'Content-Type': 'application/json' },
      })
      await new Promise((r) => setTimeout(r, 20))

      const matching = defaultCaptureNetworkEvent.mock.calls.filter(
        ([item]) => item.name === 'https://api.example.com/concurrent-same-project'
      )
      expect(matching).toHaveLength(1)
      expect(matching[0][0]).toMatchObject({
        name: 'https://api.example.com/concurrent-same-project',
        requestHeaders: { 'content-type': 'application/json' },
      })
    })

    it('installs JS network capture when a different-project client takes over native after the first owner shuts down (#30)', async () => {
      const { client: clientA, baseFetch } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      pushNativeState(ACTIVE_STATE)
      expect(stateListeners.size).toBe(1)

      // Client B (different project) is constructed while client A owns native, so B skips capture in constructor.
      const otherToken = 'other-project-token'
      const clientB = new PostHog(otherToken, {
        host: HOST,
        customStorage: seedStorage(DEFAULT_REMOTE_CONFIG, otherToken),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: true },
      })
      clients.push(clientB)
      await clientB.ready()
      // Let client B's initial async startSessionReplay / remote config evaluation settle while client A owns native.
      await new Promise((r) => setTimeout(r, 20))

      expect(pluginMock.setup).toHaveBeenCalledTimes(1)
      expect(stateListeners.size).toBe(1)

      // Client A shuts down and releases native ownership.
      await clientA.shutdown()
      clients.splice(clients.indexOf(clientA), 1)
      expect(stateListeners.size).toBe(0)
      expect(globalThis.fetch).toBe(baseFetch)

      // Client B now initializes native via startSessionRecording() and must install JS network capture.
      mockState.current = ACTIVE_STATE
      await clientB.startSessionRecording()

      expect(pluginMock.setup).toHaveBeenCalledTimes(2)
      expect(stateListeners.size).toBe(1)
      expect(globalThis.fetch).not.toBe(baseFetch)

      defaultCaptureNetworkEvent.mockClear()
      await fetch('https://api.example.com/client-b-takeover', {
        headers: { 'Content-Type': 'application/json' },
      })
      await new Promise((r) => setTimeout(r, 20))

      const matching = defaultCaptureNetworkEvent.mock.calls.filter(
        ([item]) => item.name === 'https://api.example.com/client-b-takeover'
      )
      expect(matching).toHaveLength(1)
      expect(matching[0][0]).toMatchObject({
        name: 'https://api.example.com/client-b-takeover',
        requestHeaders: { 'content-type': 'application/json' },
      })
    })

    it('does not let a shut-down client tear down a replacement client or call setup() when deferred isEnabled() resolves (#30)', async () => {
      Platform.OS = 'ios'
      const baseFetch = installMockFetch()

      let resolveClientAIsEnabled!: (enabled: boolean) => void
      pluginMock.isEnabled.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveClientAIsEnabled = resolve
          })
      )

      const makeOptions = () => ({
        host: HOST,
        customStorage: seedStorage(),
        enableSessionReplay: true,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: { captureNetworkHeaders: true },
      })

      // 1. Client A starts initializing and suspends on deferred isEnabled().
      const clientA = new PostHog(TOKEN, makeOptions())
      clients.push(clientA)
      await clientA.ready()
      await waitForExpect(2000, () => expect(pluginMock.isEnabled).toHaveBeenCalledTimes(1))
      expect(pluginMock.setup).not.toHaveBeenCalled()

      // 2. Client A shuts down (e.g. StrictMode unmount) while isEnabled() is still in flight.
      await clientA.shutdown()
      clients.splice(clients.indexOf(clientA), 1)

      // 3. Same-project Client B mounts and initializes cleanly.
      const clientB = new PostHog(TOKEN, makeOptions())
      clients.push(clientB)
      await clientB.ready()
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(1))
      expect(stateListeners.size).toBe(1)
      expect(globalThis.fetch).not.toBe(baseFetch)

      // 4. Client A's deferred isEnabled() finally resolves — must bail without tearing down B or calling setup().
      resolveClientAIsEnabled(false)
      await new Promise((r) => setTimeout(r, 20))

      expect(pluginMock.setup).toHaveBeenCalledTimes(1)
      expect(stateListeners.size).toBe(1)
      expect(globalThis.fetch).not.toBe(baseFetch)

      pushNativeState(ACTIVE_STATE)
      defaultCaptureNetworkEvent.mockClear()

      await fetch('https://api.example.com/after-shutdown-is-enabled-resolves', {
        headers: { 'Content-Type': 'application/json' },
      })
      await new Promise((r) => setTimeout(r, 20))

      const matching = defaultCaptureNetworkEvent.mock.calls.filter(
        ([item]) => item.name === 'https://api.example.com/after-shutdown-is-enabled-resolves'
      )
      expect(matching).toHaveLength(1)
      expect(matching[0][0]).toMatchObject({
        name: 'https://api.example.com/after-shutdown-is-enabled-resolves',
        requestHeaders: { 'content-type': 'application/json' },
      })
    })
  })

  describe('the session after reset()', () => {
    const REQUEST = 'https://api.example.com/after-reset'
    const SESSION_PROPERTIES = [
      PostHogPersistedProperty.SessionId,
      PostHogPersistedProperty.SessionLastTimestamp,
      PostHogPersistedProperty.SessionStartTimestamp,
    ]
    const setupSession = (): string => pluginMock.setup.mock.calls[0][0]
    const nativeSessions = (): string[] => pluginMock.startSession.mock.calls.map(([sessionId]) => sessionId)
    const drain = () => vi.advanceTimersByTimeAsync(0)
    const recordedSessions = (): string[] =>
      defaultCaptureNetworkEvent.mock.calls
        .filter(([item]) => item.name === REQUEST)
        .map(([, , meta]) => meta.sessionId)
    const request = async (): Promise<void> => {
      await fetch(REQUEST, { headers: { 'x-mark': '1' } })
      await drain()
    }

    const sessionEnds: Array<[string, (client: PostHog) => void]> = [
      ['reset()', (client) => client.reset()],
      ['resetSessionId()', (client) => client.resetSessionId()],
    ]

    // Leaves /flags unanswered, so that nothing but the test evaluates replay again after reset().
    const createRecordingClient = async (
      options: Parameters<typeof createClient>[0] = {}
    ): Promise<{ client: PostHog; baseFetch: ReturnType<typeof vi.fn> }> => {
      const { client, baseFetch } = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true },
        useFakeTimers: true,
        ...options,
      })
      const answer = baseFetch.getMockImplementation()!
      baseFetch.mockImplementation((input: unknown) =>
        String(input).includes('/flags') ? new Promise(() => {}) : answer(input)
      )
      await drain()
      pushNativeState(ACTIVE_STATE)
      pluginMock.startSession.mockClear()
      return { client, baseFetch }
    }

    const createSecondClient = async (token: string, enableSessionReplay = true): Promise<PostHog> => {
      const client = new PostHog(token, {
        host: HOST,
        customStorage: seedStorage(DEFAULT_REMOTE_CONFIG, token),
        enableSessionReplay,
        preloadFeatureFlags: false,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      clients.push(client)
      await client.ready()
      await drain()
      return client
    }

    const createClientWithNewerOwner = async (): Promise<{ client: PostHog; owner: PostHog; ownerSession: string }> => {
      const { client } = await createRecordingClient()
      const owner = await createSecondClient(TOKEN)
      const ownerSession = owner.getSessionId()
      expect(pluginMock.setup).toHaveBeenCalledTimes(2)
      expect(pluginMock.setup.mock.calls[1][0]).toBe(ownerSession)
      expect(ownerSession).not.toBe(setupSession())
      pluginMock.startSession.mockClear()
      return { client, owner, ownerSession }
    }

    const expectRecordedAfterNextEvent = async (client: PostHog): Promise<void> => {
      client.capture('next event')
      await drain()
      await request()

      const sessionId = client.getSessionId()
      expect(sessionId).not.toBe(setupSession())
      expect(nativeSessions()).toEqual([sessionId])
      expect(recordedSessions()).toEqual([sessionId])
    }

    beforeEach(() => {
      vi.useFakeTimers()
      pluginMock.reset.mockImplementation(async () => {
        mockState.current = { ...ACTIVE_STATE, lifecycleGeneration: (mockState.current?.lifecycleGeneration ?? 0) + 1 }
      })
    })

    it.each(['ios', 'android'] as const)(
      'records requests again once an event moved native to it on %s',
      async (platform) => {
        const { client, baseFetch } = await createRecordingClient({ platform })

        client.reset()
        await drain()
        expect(pluginMock.reset).toHaveBeenCalledTimes(1)
        await request()
        let answerSlowRequest!: (response: Response) => void
        baseFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (answerSlowRequest = resolve)))
        const slowRequest = fetch(REQUEST)

        expect(recordedSessions()).toEqual([])
        expect(nativeSessions()).toEqual([])

        client.capture('next event')
        answerSlowRequest(new Response('{}'))
        await slowRequest
        await drain()
        expect(recordedSessions()).toEqual([])

        await expectRecordedAfterNextEvent(client)
      }
    )

    it('waits for an event after resetSessionId(), too', async () => {
      const { client } = await createRecordingClient()

      client.resetSessionId()
      await drain()
      await request()
      expect(recordedSessions()).toEqual([])

      await expectRecordedAfterNextEvent(client)
    })

    it('keeps recording when the caller keeps the session', async () => {
      const { client } = await createRecordingClient()

      client.reset(SESSION_PROPERTIES)
      await drain()
      await request()

      expect(nativeSessions()).toEqual([])
      expect(recordedSessions()).toEqual([setupSession()])
      expect(client.getSessionId()).toBe(setupSession())
    })

    it('records requests right away when reset() ends an opt-out and restarts replay', async () => {
      const { client } = await createRecordingClient()
      await client.optOut()

      client.reset()
      await drain()
      expect(client.optedOut).toBe(false)
      expect(nativeSessions()).toHaveLength(1)
      await request()

      expect(recordedSessions()).toEqual(nativeSessions())
      expect(recordedSessions()).toEqual([client.getSessionId()])
      expect(recordedSessions()).not.toContain(setupSession())
    })

    it('waits for an event when reset() ends an opt-out and the app starts replay after it', async () => {
      const { client } = await createRecordingClient()
      await client.stopSessionRecording()
      await client.optOut()

      client.reset()
      await client.startSessionRecording(true)
      await drain()
      await request()
      expect(client.optedOut).toBe(false)
      expect(recordedSessions()).toEqual([])
      expect(nativeSessions()).toEqual([])

      await expectRecordedAfterNextEvent(client)
    })

    it('waits for an event after two resets and an identify() in the same tick', async () => {
      const { client } = await createRecordingClient()

      client.reset()
      client.reset()
      await drain()
      await request()
      expect(recordedSessions()).toEqual([])

      client.identify('next-user')
      await expectRecordedAfterNextEvent(client)
    })

    it('waits for an event when the evaluation of the next flags starts the session', async () => {
      const { client, baseFetch } = await createRecordingClient()
      baseFetch.mockImplementation(async () => new Response('{"flags":{}}'))

      client.reset()
      await vi.advanceTimersByTimeAsync(1000)
      const sessionId = client.getPersistedProperty(PostHogPersistedProperty.SessionId)
      expect(sessionId).toBeTruthy()
      expect(sessionId).not.toBe(setupSession())
      await request()
      client.reset()
      await vi.advanceTimersByTimeAsync(1000)
      await request()
      expect(recordedSessions()).toEqual([])
      expect(nativeSessions()).toEqual([])

      await expectRecordedAfterNextEvent(client)
    })

    it('records requests right away when a flags listener captures an event during reset()', async () => {
      const { client } = await createRecordingClient({ disableRemoteFeatureFlags: true })
      const unsubscribe = client.onFeatureFlags(() => client.capture('flags changed'))
      pluginMock.startSession.mockClear()

      client.reset()
      unsubscribe()
      expect(nativeSessions()).toEqual([client.getSessionId()])
      await drain()
      await request()

      expect(recordedSessions()).toEqual([client.getSessionId()])
      expect(recordedSessions()).not.toContain(setupSession())
    })

    it('keeps recording for the owner of native when a client of another project resets', async () => {
      const { client } = await createRecordingClient()
      const other = await createSecondClient('other-project-token')
      expect(pluginMock.setup).toHaveBeenCalledTimes(1)

      other.reset()
      await drain()
      await request()

      expect(nativeSessions()).toEqual([])
      expect(recordedSessions()).toEqual([setupSession()])
      expect(client.getSessionId()).toBe(setupSession())
    })

    it.each(sessionEnds)(
      'keeps recording for the owner of native when another client of its project calls %s',
      async (_, end) => {
        const { client, owner, ownerSession } = await createClientWithNewerOwner()

        end(client)
        await drain()
        client.capture('next event')
        await request()

        expect(nativeSessions()).toEqual([])
        expect(recordedSessions()).toEqual([ownerSession])
        expect(owner.getSessionId()).toBe(ownerSession)
      }
    )

    it('keeps recording after the owner of native shut down when a client of another project resets', async () => {
      const { owner, ownerSession } = await createClientWithNewerOwner()
      const other = await createSecondClient('other-project-token', false)
      await owner.shutdown()

      other.reset()
      await drain()
      await request()

      expect(recordedSessions()).toEqual([ownerSession])
    })

    it('keeps recording after the owner of native shut down when another client keeps its own session', async () => {
      const { client, owner, ownerSession } = await createClientWithNewerOwner()
      await owner.shutdown()

      client.reset(SESSION_PROPERTIES)
      await drain()
      await request()

      expect(recordedSessions()).toEqual([ownerSession])
    })

    it('waits for an event when the session is of a client that took native over and shut down', async () => {
      const { client, owner, ownerSession } = await createClientWithNewerOwner()
      client.reset()
      await owner.shutdown()

      client.reset()
      await drain()
      await request()
      expect(recordedSessions()).toEqual([])

      await expectRecordedAfterNextEvent(client)
      expect(recordedSessions()).not.toContain(ownerSession)
    })

    it.each(sessionEnds)('gets no request while setup() gives native a session that %s ended', async (_, end) => {
      let previous: string | undefined
      pluginMock.isEnabled.mockImplementationOnce(async () => {
        previous = clients[0].getSessionId()
        end(clients[0])
        clients[0].getSessionId()
        end(clients[0])
        void fetch(REQUEST)
        return false
      })
      let finishSetup!: () => void
      pluginMock.setup.mockImplementationOnce(() => new Promise<void>((resolve) => (finishSetup = resolve)))
      const { client } = await createRecordingClient()
      expect(previous).toBeTruthy()
      expect(setupSession()).toBe(previous)

      await request()
      expect(recordedSessions()).toEqual([])

      finishSetup()
      await drain()
      pluginMock.startSession.mockClear()
      await request()
      expect(recordedSessions()).toEqual([client.getSessionId()])
      expect(recordedSessions()).not.toContain(setupSession())
    })

    it('records requests again once a setup() that was pending during reset() has ended', async () => {
      let finishSetup!: () => void
      pluginMock.setup.mockImplementationOnce(() => new Promise<void>((resolve) => (finishSetup = resolve)))
      const { client } = await createRecordingClient()

      client.reset()
      client.capture('during setup')
      await drain()
      await request()
      expect(recordedSessions()).toEqual([])

      finishSetup()
      await drain()
      expect(nativeSessions().pop()).toBe(client.getSessionId())
      await request()
      expect(recordedSessions()).toEqual([client.getSessionId()])
      expect(recordedSessions()).not.toContain(setupSession())
    })
  })
})
