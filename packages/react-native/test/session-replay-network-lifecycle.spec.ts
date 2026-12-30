import { AppState, Linking, Platform } from 'react-native'
import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHog, PostHogCustomStorage, PostHogSessionReplayConfig } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { PostHogReplayNetworkCapture } from '../src/session-replay/network-capture'
import { waitForExpect, waitForNativeChain, waitForNativePluginEvaluation } from './test-utils'

// Some tests push about 16 MB of bodies through the capture, which takes seconds on a busy CI runner.
vi.setConfig({ testTimeout: 30_000 })

const stateListeners = vi.hoisted(() => new Set<(state: PostHogSessionReplayNetworkState) => void>())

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
    addSessionReplayNetworkStateListener: vi.fn((listener: (state: PostHogSessionReplayNetworkState) => void) => {
      stateListeners.add(listener)
      return () => {
        stateListeners.delete(listener)
      }
    }),
  },
}))

const pluginMock = OptionalReactNativePlugin as unknown as {
  setup: ReturnType<typeof vi.fn>
  isEnabled: ReturnType<typeof vi.fn>
  isReplayNetworkCaptureSupported: ReturnType<typeof vi.fn>
  getSessionReplayNetworkState: ReturnType<typeof vi.fn>
  captureNetworkEvent: ReturnType<typeof vi.fn>
}

const HOST = 'https://us.i.posthog.com'
const APP_URL = 'https://api.example.com/items'

const IOS_STATE: PostHogSessionReplayNetworkState = {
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
// The Android bridge does not report disable generations.
const { headersDisableGeneration: _h, bodyDisableGeneration: _b, ...androidState } = IOS_STATE
const ANDROID_STATE = androidState as PostHogSessionReplayNetworkState

const PAYLOADS_ON = {
  capturePerformance: { network_timing: true },
  sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
  hasFeatureFlags: true,
}
const PAYLOADS_OFF = {
  ...PAYLOADS_ON,
  sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: false, recordBody: false } },
}

const JSON_HEADERS = { 'content-type': 'application/json' }

const pushNativeState = (state: PostHogSessionReplayNetworkState): void => {
  for (const listener of stateListeners) {
    listener(state)
  }
}

// The capture works in short slices, so on a slow machine the records can arrive over several of these waits.
const flushMacrotasks = async (): Promise<void> => {
  let recordsBefore: number
  do {
    recordsBefore = pluginMock.captureNetworkEvent.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 10))
  } while (pluginMock.captureNetworkEvent.mock.calls.length > recordsBefore)
}

const recorded = (): any[] => pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item)

class CompletingXMLHttpRequest {
  static responseText = '{"ok":true}'
  status = 0
  responseType = ''
  responseText = ''
  private _listeners: Record<string, Array<() => void>> = {}

  open(): void {}
  setRequestHeader(): void {}
  addEventListener(event: string, listener: () => void): void {
    ;(this._listeners[event] ??= []).push(listener)
  }
  getAllResponseHeaders(): string {
    return 'content-type: application/json\r\n'
  }
  send(): void {
    this.status = 200
    this.responseText = CompletingXMLHttpRequest.responseText
    for (const listener of this._listeners['loadend'] ?? []) {
      listener()
    }
  }
}

const sendXhr = (name: string): void => {
  const xhr = new XMLHttpRequest()
  xhr.open('GET', `https://api.example.com/${name}`)
  xhr.send()
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('session replay network capture lifecycle', () => {
  const originalPlatform = Platform.OS
  const originalFetch = globalThis.fetch
  const originalXhr = globalThis.XMLHttpRequest
  const originalReadableStream = globalThis.ReadableStream
  const clients: PostHog[] = []
  let remoteConfig: object
  let configRequest: Promise<void>
  let appResponse: () => Response

  const createClient = async (
    options: { token?: string; host?: string; sessionReplayConfig?: PostHogSessionReplayConfig } = {}
  ): Promise<PostHog> => {
    const token = options.token ?? 'test-token'
    const cache: Record<string, string> = {
      [`.posthog-rn-${token}.json`]: JSON.stringify({ version: 'v1', content: { remote_config: remoteConfig } }),
    }
    const customStorage: PostHogCustomStorage = {
      getItem: async (key) => cache[key] ?? null,
      setItem: async (key, value) => {
        cache[key] = value
      },
    }
    const setupCalls = pluginMock.setup.mock.calls.length
    const client = new PostHog(token, {
      host: options.host ?? HOST,
      customStorage,
      enableSessionReplay: true,
      preloadFeatureFlags: false,
      flushInterval: 0,
      captureAppLifecycleEvents: false,
      capturePushNotificationSubscriptions: false,
      capturePushNotificationOpened: false,
      errorTracking: { autocapture: false },
      sessionReplayConfig: {
        captureNetworkHeaders: true,
        captureNetworkBodies: true,
        ...options.sessionReplayConfig,
      },
    })
    clients.push(client)
    await client.ready()
    if (setupCalls === 0) {
      await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(1))
    }
    return client
  }

  beforeEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    stateListeners.clear()
    Platform.OS = 'ios'
    remoteConfig = PAYLOADS_ON
    configRequest = Promise.resolve()
    appResponse = () => new Response('{"ok":true}', { status: 200, headers: JSON_HEADERS })
    CompletingXMLHttpRequest.responseText = '{"ok":true}'
    globalThis.XMLHttpRequest = CompletingXMLHttpRequest as unknown as typeof XMLHttpRequest
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://api.example.com/')) {
        return appResponse()
      }
      if (url.includes('/config')) {
        await configRequest
        return new Response(JSON.stringify(remoteConfig), { status: 200, headers: JSON_HEADERS })
      }
      const body = { featureFlags: { beta: 'variant-x' }, flags: {} }
      return new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS })
    }) as unknown as typeof fetch
  })

  afterEach(async () => {
    vi.useRealTimers()
    globalThis.ReadableStream = originalReadableStream
    while (clients.length > 0) {
      await clients.pop()!.shutdown()
    }
    Platform.OS = originalPlatform
    globalThis.fetch = originalFetch
    globalThis.XMLHttpRequest = originalXhr
  })

  describe('requests of another client', () => {
    it.each([
      ['the same host', HOST],
      ['another host', 'https://eu.i.posthog.com'],
    ])('are not recorded by the client that owns capture (%s)', async (_name, host) => {
      await createClient({ token: 'project-a' })
      const other = await createClient({ token: 'project-b', host })
      pushNativeState(IOS_STATE)
      await flushMacrotasks()
      pluginMock.captureNetworkEvent.mockClear()
      const sent = vi.fn()
      const patched = globalThis.fetch
      globalThis.fetch = ((input: any, init: any) => {
        sent(String(input))
        return patched(input, init)
      }) as typeof fetch

      await other.reloadFeatureFlagsAsync()
      await other.reloadRemoteConfigAsync()
      await (await fetch(APP_URL)).text()
      await flushMacrotasks()

      expect(sent).toHaveBeenCalledWith(expect.stringContaining('/flags'))
      expect(sent).toHaveBeenCalledWith(expect.stringContaining('/config'))
      expect(recorded().map((item) => item.name)).toEqual([APP_URL])
    })
  })

  describe('SDK requests sent through an app fetch wrapper that awaits first', () => {
    const wrapFetch = (): ReturnType<typeof vi.fn> => {
      const sent = vi.fn()
      const inner = globalThis.fetch
      globalThis.fetch = (async (input: any, init: any) => {
        sent(String(input))
        await Promise.resolve()
        return inner(new URL(String(input)), init)
      }) as typeof fetch
      return sent
    }

    // Like React Native's own fetch, which sends through XMLHttpRequest and marks its responses with _bodyInit.
    const useXhrFetch = (): void => {
      const respond = globalThis.fetch
      globalThis.fetch = (async (input: any, init: any) => {
        const xhr = new XMLHttpRequest()
        xhr.open(init?.method ?? 'GET', String(input))
        xhr.send(init?.body)
        return Object.assign(await respond(input, init), { _bodyInit: '' })
      }) as typeof fetch
    }

    const reloadAndFetch = async (client: PostHog, sent: ReturnType<typeof vi.fn>): Promise<string[]> => {
      await flushMacrotasks()
      sent.mockClear()
      pluginMock.captureNetworkEvent.mockClear()
      await client.reloadFeatureFlagsAsync()
      await client.reloadRemoteConfigAsync()
      await (await fetch(APP_URL)).text()
      await flushMacrotasks()
      expect(sent).toHaveBeenCalledWith(expect.stringContaining('/flags'))
      expect(sent).toHaveBeenCalledWith(expect.stringContaining('/config'))
      return recorded().map((item) => item.name)
    }

    it.each([
      ['the client that owns capture', undefined],
      ['a client on another host', 'https://eu.i.posthog.com'],
      ['a client whose host is spelled differently', 'https://EU.i.posthog.com:443'],
    ])('are not recorded for %s', async (_name, otherHost) => {
      const owner = await createClient({ token: 'project-a' })
      const client = otherHost ? await createClient({ token: 'project-b', host: otherHost }) : owner
      pushNativeState(IOS_STATE)

      expect(await reloadAndFetch(client, wrapFetch())).toEqual([APP_URL])
    })

    it('are not recorded when the wrapper is older than the client and ends in XMLHttpRequest', async () => {
      useXhrFetch()
      const sent = wrapFetch()
      const client = await createClient()
      pushNativeState(IOS_STATE)

      expect(await reloadAndFetch(client, sent)).toEqual([APP_URL])
    })

    it.each([
      ['succeeded', false],
      ['failed', true],
    ])('do not hide an app request to the same URL once the SDK request has %s', async (_name, fails) => {
      const client = await createClient()
      pushNativeState(IOS_STATE)
      const sent = wrapFetch()
      if (fails) {
        const inner = globalThis.fetch
        globalThis.fetch = (async (input: any, init: any) => {
          await inner(input, init)
          throw new TypeError('Network request failed')
        }) as typeof fetch
        client.reloadFeatureFlags({ cb: () => {} })
        await waitForExpect(2000, () => expect(sent).toHaveBeenCalledWith(expect.stringContaining('/flags')))
        await flushMacrotasks()
        globalThis.fetch = inner
      } else {
        await client.reloadFeatureFlagsAsync()
      }
      const flagsUrl = sent.mock.calls.map(([url]) => url).find((url) => url.includes('/flags'))
      pluginMock.captureNetworkEvent.mockClear()

      await (await fetch(flagsUrl)).text()
      await flushMacrotasks()
      expect(recorded().map((item) => item.name)).toEqual([flagsUrl])
    })
  })

  describe('remote flags from /config and from native', () => {
    const request = async (): Promise<any> => {
      pluginMock.captureNetworkEvent.mockClear()
      await (
        await fetch(APP_URL, { method: 'POST', headers: { ...JSON_HEADERS, 'x-mark': '1' }, body: '{"a":"b"}' })
      ).text()
      await flushMacrotasks()
      return recorded().find((item) => item.name === APP_URL)
    }

    const reloadConfig = async (client: PostHog, config: object): Promise<void> => {
      remoteConfig = config
      await client.reloadRemoteConfigAsync()
    }

    const payloads = (item: any): { headers: boolean; bodies: boolean } => ({
      headers: item.requestHeaders !== undefined && item.responseHeaders !== undefined,
      bodies: item.requestBody !== undefined && item.responseBody !== undefined,
    })
    const ON = { headers: true, bodies: true }
    const OFF = { headers: false, bodies: false }
    const withPayloads = (recordHeaders: boolean, recordBody: boolean): object => ({
      ...PAYLOADS_ON,
      sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders, recordBody } },
    })

    it.each([
      ['headers', withPayloads(false, true), { headers: false, bodies: true }],
      ['bodies', withPayloads(true, false), { headers: true, bodies: false }],
    ])('keeps %s off after a reload while native still reports them on', async (_name, config, expected) => {
      const client = await createClient()
      pushNativeState(IOS_STATE)
      expect(payloads(await request())).toEqual(ON)

      await reloadConfig(client, config)
      expect(payloads(await request())).toEqual(expected)
      pushNativeState(IOS_STATE)
      expect(payloads(await request())).toEqual(expected)
    })

    it('records nothing after a reload turned timing off while native still reports it on', async () => {
      const client = await createClient()
      pushNativeState(IOS_STATE)
      await reloadConfig(client, { ...PAYLOADS_ON, capturePerformance: { network_timing: false } })
      pushNativeState(IOS_STATE)
      expect(await request()).toBeUndefined()
    })

    it('turns payloads on again for a later /config', async () => {
      const client = await createClient()
      await reloadConfig(client, PAYLOADS_OFF)
      pushNativeState(IOS_STATE)
      await reloadConfig(client, PAYLOADS_ON)
      expect(payloads(await request())).toEqual(ON)
      pushNativeState(IOS_STATE)
      expect(payloads(await request())).toEqual(ON)
    })

    it.each([
      ['active', true],
      ['inactive', false],
    ])('keeps payloads off until a later /config when native, %s, goes from off to on', async (_name, replayActive) => {
      const client = await createClient()
      pushNativeState({ ...IOS_STATE, remoteRecordHeaders: false, remoteRecordBody: false })
      pushNativeState({ ...IOS_STATE, replayActive })
      await reloadConfig(client, PAYLOADS_OFF)
      pushNativeState({ ...IOS_STATE, remoteRecordHeaders: false, remoteRecordBody: false })
      pushNativeState(IOS_STATE)
      expect(payloads(await request())).toEqual(OFF)
      await reloadConfig(client, PAYLOADS_ON)
      expect(payloads(await request())).toEqual(ON)
    })

    it('does not take the flags native reports while it is opted out for its config', async () => {
      Platform.OS = 'android'
      const client = await createClient()
      pushNativeState(ANDROID_STATE)
      await reloadConfig(client, PAYLOADS_OFF)
      pushNativeState({
        ...ANDROID_STATE,
        replayActive: false,
        optedOut: true,
        remoteNetworkTimingEnabled: false,
        remoteRecordHeaders: false,
        remoteRecordBody: false,
      })
      pushNativeState(ANDROID_STATE)
      expect(payloads(await request())).toEqual(OFF)
    })

    it('does not let the cached config undo a newer native state when a reload fails', async () => {
      const client = await createClient()
      await flushMacrotasks()
      pushNativeState({ ...IOS_STATE, remoteRecordHeaders: false, remoteRecordBody: false })
      const working = globalThis.fetch
      globalThis.fetch = (async (input: any, init: any) =>
        String(input).includes('/config') ? new Response('{}', { status: 400 }) : working(input, init)) as typeof fetch
      await client.reloadRemoteConfigAsync()
      expect(payloads(await request())).toEqual(OFF)
    })

    it('applies the loaded /config when capture starts later than the client', async () => {
      const first = await createClient({ token: 'project-a' })
      remoteConfig = PAYLOADS_OFF
      const second = await createClient({ token: 'project-b' })
      await flushMacrotasks()
      await first.shutdown()
      await second.startSessionRecording()
      expect(stateListeners.size).toBe(1)
      pushNativeState(IOS_STATE)
      expect(payloads(await request())).toEqual(OFF)
    })
  })

  describe('remote flags of a stored /config', () => {
    const createCapture = (): PostHogReplayNetworkCapture =>
      new PostHogReplayNetworkCapture({
        getHost: () => HOST,
        getSnapshotEndpoint: () => '/s/',
        getSessionId: () => 'session',
        isOptedOut: () => false,
        isDisabled: () => false,
        isShutDown: () => false,
        getConfig: () => ({}),
        emitNetworkEvent: async () => {},
        nativeCallTimeoutMs: 10_000,
        logWarning: () => {},
      })
    const flags = (capture: PostHogReplayNetworkCapture): boolean[] => {
      const { remoteNetworkTimingEnabled, remoteRecordHeaders, remoteRecordBody } = capture.getMirrorSnapshot()
      return [remoteNetworkTimingEnabled, remoteRecordHeaders, remoteRecordBody]
    }
    const nativeOff = {
      ...IOS_STATE,
      remoteNetworkTimingEnabled: false,
      remoteRecordHeaders: false,
      remoteRecordBody: false,
    }

    it('are the starting flags, and native can turn them on and off', () => {
      const capture = createCapture()
      capture.applyCachedRemoteConfig(PAYLOADS_OFF)
      expect(flags(capture)).toEqual([true, false, false])
      capture.applyNativeState(IOS_STATE)
      expect(flags(capture)).toEqual([true, true, true])
      capture.applyNativeState(nativeOff)
      expect(flags(capture)).toEqual([false, false, false])
    })

    it.each<[string, (capture: PostHogReplayNetworkCapture) => void]>([
      ['native', (capture) => capture.applyNativeState(nativeOff)],
      [
        'a loaded /config',
        (capture) => capture.applyRemoteConfig({ ...PAYLOADS_OFF, capturePerformance: { network_timing: false } }),
      ],
    ])('do not replace the flags of %s', (_name, apply) => {
      const capture = createCapture()
      apply(capture)
      capture.applyCachedRemoteConfig(PAYLOADS_ON)
      expect(flags(capture)).toEqual([false, false, false])
    })

    it('do not lift what a loaded /config turned off', () => {
      const capture = createCapture()
      capture.applyRemoteConfig(PAYLOADS_OFF)
      capture.applyCachedRemoteConfig(PAYLOADS_ON)
      capture.applyNativeState(IOS_STATE)
      expect(flags(capture)).toEqual([true, false, false])
      capture.applyRemoteConfig(PAYLOADS_ON)
      expect(flags(capture)).toEqual([true, true, true])
    })

    it('neither turn recording off for good nor lift what a loaded response turned off', () => {
      const recordingOff = { ...PAYLOADS_ON, sessionRecording: false }
      const capture = createCapture()
      capture.applyCachedRemoteConfig(recordingOff)
      capture.applyNativeState(IOS_STATE)
      expect(capture.getMirrorSnapshot().replayActive).toBe(true)

      capture.setRecordingOff(true)
      capture.applyCachedRemoteConfig(PAYLOADS_ON)
      capture.applyNativeState(IOS_STATE)
      expect(capture.getMirrorSnapshot().replayActive).toBe(false)
    })
  })

  describe('capture shared by the clients of a project', () => {
    const MASKED_URL = 'https://api.example.com/masked'
    const SECRET_BODY = '{"password":"hunter2"}'
    let PostHogClient: typeof PostHog
    let nativeState: PostHogSessionReplayNetworkState | null

    interface SharedClientOptions {
      config?: PostHogSessionReplayConfig
      replay?: boolean
      push?: boolean
      token?: string
      defaultOptIn?: boolean
      storedOptOut?: boolean
      cachedConfig?: object
      preloadFlags?: boolean
    }

    const createShared = async ({
      config = {},
      replay = true,
      push = false,
      token = 'shared-project',
      defaultOptIn = true,
      storedOptOut = false,
      cachedConfig,
      preloadFlags = false,
    }: SharedClientOptions = {}): Promise<PostHog> => {
      const client = new PostHogClient(token, {
        host: HOST,
        ...(storedOptOut || cachedConfig
          ? {
              customStorage: {
                getItem: async () =>
                  JSON.stringify({ version: 'v1', content: { opted_out: storedOptOut, remote_config: cachedConfig } }),
                setItem: async () => {},
              },
            }
          : { persistence: 'memory' }),
        defaultOptIn,
        enableSessionReplay: replay,
        preloadFeatureFlags: preloadFlags,
        flushInterval: 0,
        captureAppLifecycleEvents: false,
        capturePushNotificationSubscriptions: push,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
        sessionReplayConfig: config,
      })
      clients.push(client)
      await client.ready()
      await flushMacrotasks()
      return client
    }

    const shutDown = async (client: PostHog): Promise<void> => {
      clients.splice(clients.indexOf(client), 1)
      await client.shutdown()
      await flushMacrotasks()
    }

    // Without what a client of an earlier test still sends: this test's modules do not know it as an SDK request.
    const appRecords = (): Array<{ item: any; sessionId: string | null }> =>
      pluginMock.captureNetworkEvent.mock.calls
        .filter(([item]) => item.name.startsWith('https://api.example.com/'))
        .map(([item, , meta]) => ({ item, sessionId: meta.sessionId }))

    const request = async (url = APP_URL, body = '{"a":"b"}'): Promise<ReturnType<typeof appRecords>> => {
      pluginMock.captureNetworkEvent.mockClear()
      await (await fetch(url, { method: 'POST', headers: { ...JSON_HEADERS, 'x-mark': '1' }, body })).text()
      await flushMacrotasks()
      return appRecords()
    }

    // What each request leaves in the recording: "timing", "headers", "bodies" or both.
    const requestKinds = async (url?: string): Promise<string[]> =>
      (await request(url)).map(
        ({ item }) =>
          [item.requestHeaders && 'headers', item.requestBody && 'bodies'].filter(Boolean).join('+') || 'timing'
      )

    // Starts a request that gets its response only when the returned function runs.
    const startRequest = (): (() => Promise<void>) => {
      let respond!: () => void
      const responded = new Promise<void>((resolve) => (respond = resolve))
      const respondNow = appResponse
      appResponse = () => responded.then(respondNow) as unknown as Response
      pluginMock.captureNetworkEvent.mockClear()
      const pending = fetch(APP_URL)
      appResponse = respondNow
      return async () => {
        respond()
        await (await pending).text()
        await flushMacrotasks()
      }
    }

    const sentNetworkTelemetry = (): boolean[] =>
      pluginMock.setup.mock.calls.map(([, , config]) => config.sessionReplay.sdkReplayConfig.captureNetworkTelemetry)

    const setNative = (change: Partial<PostHogSessionReplayNetworkState>): void => {
      nativeState = { ...nativeState!, ...change }
      pushNativeState(nativeState)
    }

    const PAYLOADS = { captureNetworkHeaders: true, captureNetworkBodies: true }
    const HEADERS = { captureNetworkHeaders: true }
    const MASK = {
      maskCapturedNetworkRequest: (item: any) =>
        item.url === MASKED_URL ? null : { ...item, url: `${item.url}?masked` },
    }

    beforeEach(async () => {
      // The shared state lives as long as the process, so every test starts a new one.
      vi.resetModules()
      PostHogClient = (await import('../src')).PostHog
      nativeState = IOS_STATE
      pluginMock.getSessionReplayNetworkState.mockImplementation(async () => nativeState)
    })

    afterEach(() => {
      pluginMock.getSessionReplayNetworkState.mockImplementation(async () => null)
      pluginMock.isEnabled.mockImplementation(async () => true)
      pluginMock.isReplayNetworkCaptureSupported.mockImplementation(() => true)
    })

    describe('settings', () => {
      it.each([
        ['after shutdown()', true],
        ['without shutdown()', false],
      ])('records every request once for a client that is created again %s', async (_name, shutsDown) => {
        const baseFetch = globalThis.fetch
        const first = await createShared({ config: PAYLOADS })
        if (shutsDown) {
          await shutDown(first)
          expect(globalThis.fetch).toBe(baseFetch)
        }
        const second = await createShared({ config: PAYLOADS })
        expect(stateListeners.size).toBe(1)
        expect(sentNetworkTelemetry()).toEqual([false, false])
        expect(await requestKinds()).toEqual(['headers+bodies'])

        await shutDown(second)
        if (!shutsDown) {
          expect(await requestKinds()).toEqual(['headers+bodies'])
          await shutDown(first)
        }
        expect(stateListeners.size).toBe(0)
        expect(globalThis.fetch).toBe(baseFetch)
      })

      it.each<[string, PostHogSessionReplayConfig, string[]]>([
        ['no network options', {}, ['timing']],
        ['only headers', HEADERS, ['headers']],
        ['captureNetworkTelemetry false', { ...PAYLOADS, captureNetworkTelemetry: false }, []],
      ])('are those of a newer client that records, with %s, until it shuts down', async (_name, config, kinds) => {
        await createShared({ config: PAYLOADS })
        const second = await createShared({ config })
        expect(sentNetworkTelemetry()).toEqual([false, false])
        expect(await requestKinds()).toEqual(kinds)

        await shutDown(second)
        expect(await requestKinds()).toEqual(['headers+bodies'])
        expect(sentNetworkTelemetry()).toEqual([false, false])
      })

      it('stay when a client with replay off takes native over', async () => {
        await createShared({ config: PAYLOADS })
        await createShared({ config: HEADERS, replay: false, push: true })
        expect(sentNetworkTelemetry()).toEqual([false, false])
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('are those of the client that started the recording last', async () => {
        const first = await createShared({ config: PAYLOADS })
        await createShared({ config: HEADERS })
        await first.startSessionRecording()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('are those of a client whose replay starts after native was set up for something else', async () => {
        await createShared({ config: PAYLOADS })
        remoteConfig = { ...PAYLOADS_ON, sessionRecording: { ...PAYLOADS_ON.sessionRecording, eventTriggers: ['go'] } }
        const second = await createShared({ config: HEADERS, push: true })
        expect(sentNetworkTelemetry()).toEqual([false, false])
        expect(await requestKinds()).toEqual(['headers+bodies'])

        second.capture('go')
        await flushMacrotasks()
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('go to the client that owns native before a newer one that never set it up', async () => {
        const first = await createShared({ config: PAYLOADS })
        await createShared({ config: HEADERS })
        pluginMock.isEnabled.mockImplementationOnce(() => new Promise(() => {}))
        await createShared()
        await first.startSessionRecording()
        expect(sentNetworkTelemetry()).toHaveLength(2)

        await shutDown(first)
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('go to a client that is opted in before a newer one that is not', async () => {
        await createShared({ config: HEADERS })
        const optedOut = await createShared({ config: PAYLOADS, defaultOptIn: false })
        const third = await createShared({ config: HEADERS })
        await shutDown(third)
        expect(optedOut.optedOut).toBe(true)
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('go to a client that is opted out when no other one is left, and apply as soon as it opts in', async () => {
        const optedOut = await createShared({ config: PAYLOADS, defaultOptIn: false })
        await shutDown(await createShared({ config: HEADERS }))
        expect(await requestKinds()).toEqual([])
        void optedOut.optIn()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('are never those of a client with replay off, until the app starts its recording', async () => {
        const client = await createShared({ config: PAYLOADS, replay: false })
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual([])
        await client.startSessionRecording()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('are never those of a client with replay off that set native up for push, until the app starts its recording', async () => {
        const client = await createShared({ config: PAYLOADS, replay: false, push: true })
        expect(sentNetworkTelemetry()).toEqual([false])
        expect(await requestKinds()).toEqual([])
        await client.startSessionRecording()
        expect(sentNetworkTelemetry()).toEqual([false])
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('stay when a client with replay off takes native over and brings the first network options', async () => {
        await createShared()
        await createShared({ config: PAYLOADS, replay: false, push: true })
        expect(sentNetworkTelemetry()).toEqual([true, false])
        expect(await requestKinds()).toEqual(['timing'])
      })

      it('are those of a client with replay off from the setup() that starts its recording', async () => {
        await shutDown(await createShared())
        const client = await createShared({ config: PAYLOADS, replay: false })
        pluginMock.setup.mockImplementationOnce(() => new Promise(() => {}))
        void client.startSessionRecording()
        await flushMacrotasks()
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('keep native network recording off for a client that had it on before', async () => {
        await createShared()
        const second = await createShared({ config: PAYLOADS })
        expect(sentNetworkTelemetry()).toEqual([true, false])
        await shutDown(second)
        expect(await requestKinds()).toEqual(['timing'])
      })
    })

    describe('next to native network recording', () => {
      it('does not start for a client that never controls native', async () => {
        const baseFetch = globalThis.fetch
        await createShared()
        const second = await createShared({ config: PAYLOADS, replay: false })
        expect(sentNetworkTelemetry()).toEqual([true])
        expect(stateListeners.size).toBe(0)
        expect(globalThis.fetch).toBe(baseFetch)

        await second.startSessionRecording()
        expect(sentNetworkTelemetry()).toEqual([true, false])
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('does not start for it either when the client that controls native turned network recording off', async () => {
        await createShared({ config: { captureNetworkTelemetry: false } })
        await createShared({ config: PAYLOADS, replay: false })
        expect(sentNetworkTelemetry()).toEqual([false])
        expect(stateListeners.size).toBe(0)
      })

      it('does not start before setup() turned that off when the client that had it on is gone', async () => {
        await shutDown(await createShared())
        const second = await createShared({ config: PAYLOADS, replay: false })
        expect(await requestKinds()).toEqual([])

        await second.startSessionRecording()
        expect(sentNetworkTelemetry()).toEqual([true, false])
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })
    })

    describe('setup() tells native why network recording is off', () => {
      const TIMING_OFF = { ...PAYLOADS_ON, capturePerformance: { network_timing: false } }
      const OFF = { captureNetworkTelemetry: false }

      describe.each(['ios', 'android'] as const)('on %s', (os) => {
        beforeEach(async () => {
          // Resetting the modules gave the client its own Platform.
          const reactNative = await import('react-native')
          reactNative.Platform.OS = os
          vi.spyOn(console, 'warn').mockImplementation(() => {})
        })

        afterEach(() => vi.mocked(console.warn).mockRestore())

        it.each<
          [
            string,
            { config?: PostHogSessionReplayConfig; other?: PostHogSessionReplayConfig; hasBridge?: boolean },
            boolean,
            boolean,
          ]
        >([
          ['no local reason', {}, false, false],
          ['captureNetworkTelemetry false', { config: OFF }, true, true],
          ['captureNetworkTelemetry 0', { config: { captureNetworkTelemetry: 0 as never } }, true, true],
          ['captureNetworkTelemetry null', { config: { captureNetworkTelemetry: null as never } }, false, false],
          ['JS capture', { config: HEADERS }, true, false],
          ['JS capture and captureNetworkTelemetry false', { config: { ...HEADERS, ...OFF } }, true, true],
          ['JS capture that the native build does not support', { config: HEADERS, hasBridge: false }, false, false],
          ['a mask callback', { config: MASK }, true, true],
          ['a mask callback that the native build does not support', { config: MASK, hasBridge: false }, true, true],
          ['JS capture of another live client', { other: HEADERS }, true, false],
          ['a mask callback of another live client', { other: MASK }, true, true],
        ])('with %s', async (_name, { config, other, hasBridge = true }, isOff, isOffForOtherProjects) => {
          pluginMock.isReplayNetworkCaptureSupported.mockImplementation(() => hasBridge)
          const sent: unknown[] = []
          for (const cachedConfig of [PAYLOADS_ON, TIMING_OFF]) {
            remoteConfig = cachedConfig
            const others = other ? [await createShared({ config: other, cachedConfig })] : []
            const client = await createShared({ config, cachedConfig })
            const { captureNetworkTelemetry, networkCaptureOffLocally } =
              pluginMock.setup.mock.lastCall![2].sessionReplay.sdkReplayConfig
            sent.push([captureNetworkTelemetry, networkCaptureOffLocally])
            for (const live of [client, ...others]) {
              await shutDown(live)
            }
          }
          // The project's setting turns only captureNetworkTelemetry off, and only on iOS: Android applies it natively.
          expect(sent).toEqual([
            [!isOff, isOffForOtherProjects],
            [!isOff && os === 'android', isOffForOtherProjects],
          ])
        })
      })
    })

    describe('mask callback of another live client', () => {
      it('applies to a newer client without one, until its client shuts down', async () => {
        const first = await createShared({ config: MASK })
        await createShared({ config: PAYLOADS })
        expect(await request(MASKED_URL)).toEqual([])
        expect((await request()).map(({ item }) => item.name)).toEqual([`${APP_URL}?masked`])

        const respond = startRequest()
        await shutDown(first)
        await respond()
        expect(appRecords()).toEqual([])
        expect((await request()).map(({ item }) => item.name)).toEqual([APP_URL])
      })

      it('is the newest one, and never replaces the one of the client that records', async () => {
        await createShared({ config: MASK, replay: false })
        await createShared({ config: PAYLOADS })
        const newest = { maskCapturedNetworkRequest: (item: any) => ({ ...item, url: `${item.url}?newest` }) }
        await createShared({ config: newest, replay: false })
        expect((await request()).map(({ item }) => item.name)).toEqual([`${APP_URL}?newest`])

        await createShared({ config: MASK })
        await createShared({ config: newest, replay: false })
        expect((await request()).map(({ item }) => item.name)).toEqual([`${APP_URL}?masked`])
      })

      it('applies to a client without network options that is created again', async () => {
        const first = await createShared()
        await createShared({ config: MASK, replay: false })
        await shutDown(first)
        await createShared()
        expect(sentNetworkTelemetry()).toEqual([true, false])
        expect((await request()).map(({ item }) => item.name)).toEqual([`${APP_URL}?masked`])
        expect(await request(MASKED_URL)).toEqual([])
      })

      it.each([
        ['gets bodies that are already redacted', true],
        ['leaves the raw bodies to a callback of the client that records', false],
      ])('%s', async (_name, isOfOtherClient) => {
        const seen: any[] = []
        const mask = {
          maskCapturedNetworkRequest: (item: any) => {
            seen.push(item)
            return { ...item, url: `${item.url}?masked` }
          },
        }
        await createShared({ config: { ...PAYLOADS, ...(isOfOtherClient ? {} : mask) } })
        await createShared({ config: mask, replay: false })
        appResponse = () => new Response(SECRET_BODY, { headers: JSON_HEADERS })
        const [record] = await request(APP_URL, SECRET_BODY)
        expect(record.item.name).toBe(`${APP_URL}?masked`)
        for (const { requestBody, responseBody } of [seen[0], record.item]) {
          const bodies = [requestBody, responseBody]
          expect(bodies).toEqual(
            isOfOtherClient
              ? [expect.stringContaining('redacted'), expect.stringContaining('redacted')]
              : [SECRET_BODY, SECRET_BODY]
          )
          expect(JSON.stringify(bodies).includes('hunter2')).toBe(!isOfOtherClient)
        }
      })

      it('keeps native from recording when the native build cannot take records from JS', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        pluginMock.isReplayNetworkCaptureSupported.mockImplementation(() => false)
        const first = await createShared({ config: MASK })
        const second = await createShared()
        await shutDown(second)
        await shutDown(first)
        await createShared()
        expect(sentNetworkTelemetry()).toEqual([false, false, true])
        warn.mockRestore()
      })
    })

    describe('when the settings change hands', () => {
      it.each<[string, (first: PostHog) => Promise<unknown>]>([
        ['a newer client takes over', () => createShared({ config: HEADERS })],
        ['the client shuts down', (first) => shutDown(first)],
      ])('drops requests in flight and keeps the native state when %s', async (_name, change) => {
        await createShared({ config: HEADERS })
        const first = await createShared({ config: PAYLOADS })
        const respond = startRequest()
        // Nothing reports the state again, so only what is known already can say that replay is active.
        nativeState = null
        await change(first)
        await respond()
        expect(appRecords()).toEqual([])
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('records nothing while only clients with replay off are left, until one starts recording', async () => {
        const first = await createShared({ config: PAYLOADS })
        const second = await createShared({ config: HEADERS, replay: false })
        await shutDown(first)
        await createShared({ config: PAYLOADS, replay: false })
        // It cannot take native over yet, because its setup() waits.
        pluginMock.isEnabled.mockImplementationOnce(() => new Promise(() => {}))
        await createShared({ config: PAYLOADS, token: 'other-project' })
        expect(stateListeners.size).toBe(1)
        expect(await requestKinds()).toEqual([])

        await second.startSessionRecording()
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('does not go back to a client whose recording the app stopped, until the app starts it again', async () => {
        const first = await createShared({ config: PAYLOADS })
        await first.stopSessionRecording()
        const second = await createShared()
        setNative({ replayActivationGeneration: 2, stopGeneration: 1 })
        expect(await requestKinds()).toEqual(['timing'])
        await shutDown(second)
        expect(await requestKinds()).toEqual([])

        await first.startSessionRecording()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('goes to a client with replay off when the app started its recording', async () => {
        const first = await createShared({ config: PAYLOADS })
        const second = await createShared({ config: HEADERS, replay: false })
        await second.startSessionRecording()
        await first.startSessionRecording()
        expect(await requestKinds()).toEqual(['headers+bodies'])
        await shutDown(first)
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('does not go back to a client whose start finishes after its shutdown()', async () => {
        await createShared({ config: PAYLOADS })
        const second = await createShared({ config: HEADERS, replay: false })
        let finishSetup!: () => void
        pluginMock.setup.mockImplementationOnce(() => new Promise<void>((resolve) => (finishSetup = resolve)))
        const starting = second.startSessionRecording()
        await flushMacrotasks()
        await shutDown(second)
        finishSetup()
        await starting
        expect((OptionalReactNativePlugin as any).startRecording).toHaveBeenCalled()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('goes to a new client with replay on before that one has set native up', async () => {
        const first = await createShared({ config: PAYLOADS })
        await createShared({ replay: false })
        await shutDown(first)
        pluginMock.isEnabled.mockImplementationOnce(() => new Promise(() => {}))
        await createShared({ config: HEADERS })
        expect(sentNetworkTelemetry()).toHaveLength(1)
        expect(await requestKinds()).toEqual(['headers'])
      })
    })

    describe('loaded /config', () => {
      const reload = async (client: PostHog, config: object): Promise<void> => {
        remoteConfig = config
        await client.reloadRemoteConfigAsync()
        await flushMacrotasks()
      }

      it('applies when a client loads it that does not record', async () => {
        const first = await createShared({ config: PAYLOADS })
        await createShared({ config: PAYLOADS })
        await reload(first, PAYLOADS_OFF)
        expect(await requestKinds()).toEqual(['timing'])
        await reload(first, PAYLOADS_ON)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('still applies to a client that is created after the one that loaded it shut down', async () => {
        const first = await createShared({ config: PAYLOADS })
        await reload(first, PAYLOADS_OFF)
        await shutDown(first)
        configRequest = new Promise(() => {})
        await createShared({ config: PAYLOADS })
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(['timing'])
      })

      it('does not count when its client shut down meanwhile', async () => {
        const first = await createShared({ config: PAYLOADS })
        let respond!: () => void
        configRequest = new Promise((resolve) => (respond = resolve))
        const loading = first.reloadRemoteConfigAsync()
        await flushMacrotasks()
        configRequest = Promise.resolve()
        const second = await createShared({ config: PAYLOADS })
        await shutDown(first)
        remoteConfig = PAYLOADS_OFF
        respond()
        await loading
        await shutDown(second)
        configRequest = new Promise(() => {})
        await createShared({ config: PAYLOADS })
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it.each([
        ['', false],
        [', also when its client asks again meanwhile', true],
      ])('is the one requested last, not the one that arrives last%s', async (_name, asksAgain) => {
        const first = await createShared({ config: PAYLOADS })
        const second = await createShared({ config: PAYLOADS })
        const answerNow = globalThis.fetch
        let respond!: () => void
        const responded = new Promise<void>((resolve) => (respond = resolve))
        globalThis.fetch = (async (input: any, init: any) => {
          if (!String(input).includes('/config')) {
            return answerNow(input, init)
          }
          await responded
          return new Response(JSON.stringify(PAYLOADS_ON), { status: 200, headers: JSON_HEADERS })
        }) as typeof fetch
        const loads = [first.reloadRemoteConfigAsync()]
        await flushMacrotasks()
        globalThis.fetch = answerNow
        await reload(second, PAYLOADS_OFF)
        if (asksAgain) {
          loads.push(first.reloadRemoteConfigAsync())
        }
        respond()
        await Promise.all(loads)
        await flushMacrotasks()
        expect(await requestKinds()).toEqual(['timing'])

        await reload(first, PAYLOADS_ON)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('does not apply to another project', async () => {
        await createShared({ config: PAYLOADS })
        const other = await createShared({ config: PAYLOADS, token: 'other-project' })
        await reload(other, PAYLOADS_OFF)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })
    })

    describe('payloads before the first loaded /config', () => {
      const setConfigResponse = (respond: () => Response): void => {
        const respondToOthers = globalThis.fetch
        globalThis.fetch = (async (input: any, init: any) =>
          String(input).includes('/config') ? respond() : respondToOthers(input, init)) as typeof fetch
      }
      const holdConfigRequest = (): (() => Promise<void>) => {
        let answer!: () => void
        configRequest = new Promise<void>((resolve) => (answer = resolve))
        return async () => {
          answer()
          await flushMacrotasks()
        }
      }

      const setPlatform = async (os: 'ios' | 'android'): Promise<void> => {
        // Resetting the modules gave the client its own Platform.
        const reactNative = await import('react-native')
        reactNative.Platform.OS = os
        nativeState = os === 'ios' ? IOS_STATE : ANDROID_STATE
      }

      beforeEach(() => setPlatform('android'))

      it.each([
        ['on', PAYLOADS_ON, 'headers+bodies'],
        ['off', PAYLOADS_OFF, 'timing'],
      ])('are left out on Android, then follow it when it has them %s', async (_name, loaded, expected) => {
        const answerConfig = holdConfigRequest()
        remoteConfig = loaded
        await createShared({ config: PAYLOADS, cachedConfig: PAYLOADS_ON })
        expect(await requestKinds()).toEqual(['timing'])
        setNative({ replayActivationGeneration: 2 })
        expect(await requestKinds()).toEqual(['timing'])

        const finishRequest = startRequest()
        await answerConfig()
        await finishRequest()
        const [{ item }] = appRecords()
        expect(item.responseStatus).toBe(200)
        expect(item).not.toHaveProperty('responseHeaders')
        expect(item).not.toHaveProperty('responseBody')

        expect(await requestKinds()).toEqual([expected])
      })

      it('are recorded on iOS, which drops them itself when that /config turns them off', async () => {
        await setPlatform('ios')
        const answerConfig = holdConfigRequest()
        await createShared({ config: PAYLOADS, cachedConfig: PAYLOADS_ON })
        expect(await requestKinds()).toEqual(['headers+bodies'])
        await answerConfig()
      })

      it.each([
        ['fails', () => new Response('{}', { status: 400 })],
        ['is answered with 304', () => new Response(null, { status: 304 })],
      ])('stay left out on Android while the load %s', async (_name, respond) => {
        const working = globalThis.fetch
        setConfigResponse(respond)
        const client = await createShared({ config: PAYLOADS, cachedConfig: PAYLOADS_ON })
        await client.reloadRemoteConfigAsync()
        expect(await requestKinds()).toEqual(['timing'])

        globalThis.fetch = working
        await client.shutdown()
        await createShared({ config: PAYLOADS, cachedConfig: PAYLOADS_ON })
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('do not wait again on Android for another client, a client created again, or after reset()', async () => {
        const first = await createShared({ config: PAYLOADS })
        const answerConfig = holdConfigRequest()
        const second = await createShared({ config: PAYLOADS })
        expect(await requestKinds()).toEqual(['headers+bodies'])

        await shutDown(second)
        await shutDown(first)
        const third = await createShared({ config: PAYLOADS, cachedConfig: PAYLOADS_ON })
        expect(await requestKinds()).toEqual(['headers+bodies'])

        third.reset()
        third.getSessionId()
        setNative({ replayActivationGeneration: 2, lifecycleGeneration: 1 })
        expect(await requestKinds()).toEqual(['headers+bodies'])
        await answerConfig()
      })
    })

    describe('recording turned off by a loaded /config', () => {
      const RECORDING_OFF = { ...PAYLOADS_ON, sessionRecording: false }

      const reload = async (client: PostHog, config: object): Promise<void> => {
        remoteConfig = config
        await client.reloadRemoteConfigAsync()
        await flushMacrotasks()
      }

      it('drops a request in flight, also when a later /config turns it on before the response', async () => {
        const client = await createShared({ config: PAYLOADS })
        const respond = startRequest()
        await reload(client, RECORDING_OFF)
        await reload(client, PAYLOADS_ON)
        pushNativeState(IOS_STATE)
        await respond()
        expect(appRecords()).toEqual([])
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('holds while native still records, until a later /config turns it on', async () => {
        const mask = vi.fn((item: any) => item)
        const client = await createShared({ config: { ...PAYLOADS, maskCapturedNetworkRequest: mask } })
        await reload(client, RECORDING_OFF)
        expect(await requestKinds()).toEqual([])
        setNative({ stopGeneration: 1, lifecycleGeneration: 1, replayActivationGeneration: 2 })
        expect(await requestKinds()).toEqual([])
        expect(mask).not.toHaveBeenCalled()

        await reload(client, PAYLOADS_ON)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('holds before native has reported a state', async () => {
        remoteConfig = RECORDING_OFF
        nativeState = null
        const client = await createShared({ config: PAYLOADS })
        expect(await requestKinds()).toEqual([])

        nativeState = IOS_STATE
        await reload(client, PAYLOADS_ON)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('holds for a client that takes over, until that one loads a /config that turns it on', async () => {
        const first = await createShared({ config: PAYLOADS })
        await reload(first, RECORDING_OFF)
        const second = await createShared({ config: PAYLOADS })
        await second.startSessionRecording()
        await shutDown(first)
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual([])

        await reload(second, PAYLOADS_ON)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })
    })

    describe('recording switch in the last /config or /flags response', () => {
      const plugin = OptionalReactNativePlugin as any
      const respond = (body: object, status = 200): Response =>
        new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
      const failed = (): Response => respond({}, 400)
      const configWith = (sessionRecording?: unknown) => (): Response => respond({ ...PAYLOADS_ON, sessionRecording })
      const flagsWith = (sessionRecording?: unknown) => (): Response =>
        respond({ featureFlags: {}, flags: {}, sessionRecording })
      const ON = { endpoint: '/s/' }
      const ALL = ['headers+bodies']

      let answerConfig: () => Response | Promise<Response>
      let answerFlags: () => Response | Promise<Response>

      const loadConfig = async (client: PostHog, answer: typeof answerConfig): Promise<void> => {
        answerConfig = answer
        await client.reloadRemoteConfigAsync()
        await flushMacrotasks()
      }
      const loadFlags = async (client: PostHog, answer: typeof answerFlags): Promise<void> => {
        answerFlags = answer
        await client.reloadFeatureFlagsAsync()
        await flushMacrotasks()
      }
      const config = (answer: typeof answerConfig) => (client: PostHog) => loadConfig(client, answer)
      const flags = (answer: typeof answerFlags) => (client: PostHog) => loadFlags(client, answer)

      const sdkRecords = (): boolean => {
        const lastCall = (method: any): number => Math.max(0, ...method.mock.invocationCallOrder)
        return lastCall(plugin.startRecording) >= lastCall(plugin.stopRecording)
      }

      beforeEach(() => {
        answerConfig = () => respond(PAYLOADS_ON)
        answerFlags = flagsWith()
        const answerOthers = globalThis.fetch
        globalThis.fetch = (async (input: any, init: any) => {
          const url = String(input)
          return url.includes('/flags')
            ? answerFlags()
            : url.includes('/config')
              ? answerConfig()
              : answerOthers(input, init)
        }) as typeof fetch
      })

      it.each<[string, Array<(client: PostHog) => Promise<void>>, string[]]>([
        [
          '/config payloads off, /flags payloads on',
          [config(() => respond(PAYLOADS_OFF)), flags(flagsWith(PAYLOADS_ON.sessionRecording))],
          ['timing'],
        ],
        ['/config payloads on, /flags payloads off', [flags(flagsWith(PAYLOADS_OFF.sessionRecording))], ALL],
        ['/flags off', [flags(flagsWith(false))], []],
        ['/flags off, /flags on', [flags(flagsWith(false)), flags(flagsWith(ON))], ALL],
        ['/flags off, /flags without it', [flags(flagsWith(false)), flags(flagsWith())], []],
        ['/flags off, failed /flags', [flags(flagsWith(false)), flags(failed)], []],
        ['/flags off, /config on', [flags(flagsWith(false)), config(() => respond(PAYLOADS_ON))], ALL],
        ['/flags off, /config off', [flags(flagsWith(false)), config(configWith(false))], []],
        [
          '/flags off, /config without it, /flags without it',
          [flags(flagsWith(false)), config(configWith()), flags(flagsWith())],
          ['timing'],
        ],
        ['/flags off, failed /config', [flags(flagsWith(false)), config(failed)], []],
        ['/config off, /flags on', [config(configWith(false)), flags(flagsWith(ON))], ['timing']],
        ['/config off, /flags without it', [config(configWith(false)), flags(flagsWith())], []],
        [
          '/config off, /flags on, /flags off',
          [config(configWith(false)), flags(flagsWith(ON)), flags(flagsWith(false))],
          [],
        ],
        [
          '/config off, /flags on, /config off',
          [config(configWith(false)), flags(flagsWith(ON)), config(configWith(false))],
          [],
        ],
      ])('decides, as it does for the native recorder: %s', async (_name, loads, expected) => {
        const client = await createShared({ config: PAYLOADS })
        expect(await requestKinds()).toEqual(ALL)
        for (const load of loads) {
          await load(client)
        }
        expect(sdkRecords()).toBe(expected.length > 0)
        expect(await requestKinds()).toEqual(expected)
        // Native can still report the recording that the SDK is stopping.
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(expected)
      })

      it('turns capture on when the /flags load of the launch starts the recording that /config had off', async () => {
        answerConfig = configWith(false)
        answerFlags = flagsWith(ON)
        await createShared({ config: PAYLOADS, preloadFlags: true })
        expect(sentNetworkTelemetry()).toEqual([false])
        expect(await requestKinds()).toEqual(['timing'])
      })

      it.each<[string, (client: PostHog) => Promise<unknown>]>([
        ['a flags reload', (client) => client.reloadFeatureFlagsAsync()],
        ['the /flags load after a /config', (client) => client.reloadRemoteConfigAsync()],
      ])('holds against a native state that was read during %s', async (_name, load) => {
        const mask = vi.fn((item: any) => item)
        const client = await createShared({
          config: { ...PAYLOADS, maskCapturedNetworkRequest: mask },
          preloadFlags: true,
        })
        expect(await requestKinds()).toEqual(ALL)
        mask.mockClear()
        const reads: Array<(state: PostHogSessionReplayNetworkState) => void> = []
        pluginMock.getSessionReplayNetworkState.mockImplementation(() => new Promise((resolve) => reads.push(resolve)))
        let finishStop!: () => void
        plugin.stopRecording.mockImplementationOnce(() => new Promise<void>((resolve) => (finishStop = resolve)))
        answerFlags = flagsWith(false)
        await load(client)
        await flushMacrotasks()
        expect(reads.length).toBeGreaterThan(0)
        reads.forEach((answer) => answer(IOS_STATE))
        await flushMacrotasks()
        expect(await requestKinds()).toEqual([])
        expect(mask).not.toHaveBeenCalled()

        pluginMock.getSessionReplayNetworkState.mockImplementation(async () => nativeState)
        finishStop()
        await loadFlags(client, flagsWith(ON))
        expect(await requestKinds()).toEqual(ALL)
      })

      it('drops a request in flight when /flags turns recording off and on before the response', async () => {
        const client = await createShared({ config: PAYLOADS })
        const finishRequest = startRequest()
        await loadFlags(client, flagsWith(false))
        await loadFlags(client, flagsWith(ON))
        await finishRequest()
        expect(appRecords()).toEqual([])
      })

      it.each<[string, () => Response, () => Response, string[]]>([
        ['on after a /config off', flagsWith(ON), configWith(false), ['timing']],
        ['off after a /config on', flagsWith(false), () => respond(PAYLOADS_ON), []],
      ])('is the one that arrives last, a /flags %s', async (_name, lateFlags, earlyConfig, expected) => {
        const client = await createShared({ config: PAYLOADS })
        let arrive!: () => void
        const arrived = new Promise<void>((resolve) => (arrive = resolve))
        answerFlags = async () => {
          await arrived
          return lateFlags()
        }
        const loadingFlags = client.reloadFeatureFlagsAsync()
        await flushMacrotasks()
        await loadConfig(client, earlyConfig)
        arrive()
        await loadingFlags
        await flushMacrotasks()
        expect(sdkRecords()).toBe(expected.length > 0)
        expect(await requestKinds()).toEqual(expected)
      })

      it('is not a cached one', async () => {
        answerConfig = failed
        const client = await createShared({
          config: PAYLOADS,
          cachedConfig: { ...PAYLOADS_ON, sessionRecording: false },
        })
        await loadFlags(client, flagsWith())
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(ALL)
      })

      it('is not one that arrives after its client shut down', async () => {
        const first = await createShared({ config: PAYLOADS })
        let arrive!: () => void
        const arrived = new Promise<void>((resolve) => (arrive = resolve))
        answerFlags = async () => {
          await arrived
          return flagsWith(false)()
        }
        const loadingFlags = first.reloadFeatureFlagsAsync()
        await flushMacrotasks()
        const second = await createShared({ config: PAYLOADS })
        await shutDown(first)
        arrive()
        await loadingFlags
        expect(await requestKinds()).toEqual(ALL)
        await shutDown(second)
        answerConfig = () => new Promise(() => {})
        await createShared({ config: PAYLOADS })
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(ALL)
      })

      it('applies to every client of the project, also to one created later', async () => {
        const first = await createShared({ config: PAYLOADS })
        const second = await createShared({ config: PAYLOADS })
        await loadFlags(first, flagsWith(false))
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual([])
        await shutDown(first)
        await shutDown(second)

        answerConfig = () => new Promise(() => {})
        const third = await createShared({ config: PAYLOADS })
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual([])
        await loadFlags(third, flagsWith(ON))
        expect(await requestKinds()).toEqual(ALL)
      })

      it.each<[string, (client: PostHog) => unknown]>([
        ['reset()', (client) => client.reset()],
        [
          'an opt-out and opt-in',
          async (client) => {
            await client.optOut()
            await client.optIn()
          },
        ],
        [
          'a stop that native refuses without a state to read',
          async (client) => {
            nativeState = null
            plugin.stopRecording.mockImplementationOnce(async () => {
              throw new Error('refused')
            })
            await client.stopSessionRecording()
          },
        ],
      ])('stays off after %s', async (_name, run) => {
        const client = await createShared({ config: PAYLOADS })
        await loadFlags(client, flagsWith(false))
        answerFlags = flagsWith()
        await run(client)
        await flushMacrotasks()
        expect(await requestKinds()).toEqual([])
        pushNativeState({ ...IOS_STATE, lifecycleGeneration: 5 })
        expect(await requestKinds()).toEqual([])
      })
    })

    describe('a stop that native has not handled yet', () => {
      const plugin = OptionalReactNativePlugin as any
      let onNativeStop: () => void | Promise<void>

      // As on both platforms: a stop or start is ignored while opted out, and opt-in starts the recorder unless a stop
      // was the last one that counted.
      const simulateNative = (): void => {
        let wanted = true
        const generations = (): Partial<PostHogSessionReplayNetworkState> => ({
          stopGeneration: nativeState!.stopGeneration + 1,
          lifecycleGeneration: nativeState!.lifecycleGeneration + 1,
          replayActivationGeneration: nativeState!.replayActivationGeneration + 1,
        })
        plugin.stopRecording.mockImplementation(async () => {
          if (!nativeState!.optedOut) {
            await onNativeStop()
            wanted = false
            setNative({ replayActive: false, explicitlyStopped: true, stopGeneration: nativeState!.stopGeneration + 1 })
          }
        })
        plugin.startRecording.mockImplementation(async () => {
          if (!nativeState!.optedOut) {
            wanted = true
            setNative({
              replayActive: true,
              explicitlyStopped: false,
              replayActivationGeneration: nativeState!.replayActivationGeneration + 1,
            })
          }
        })
        plugin.setOptOut.mockImplementation(async (optedOut: boolean) => {
          if (optedOut !== nativeState!.optedOut) {
            setNative({ ...generations(), replayActive: !optedOut && wanted, optedOut })
          }
        })
        plugin.reset.mockImplementation(async () => setNative(generations()))
      }

      const deferStop = (): (() => void) => {
        let finish!: () => void
        const finished = new Promise<void>((resolve) => (finish = resolve))
        onNativeStop = () => finished
        return finish
      }

      beforeEach(() => {
        onNativeStop = () => {}
        simulateNative()
      })

      afterEach(() => {
        for (const method of ['stopRecording', 'startRecording', 'setOptOut', 'reset']) {
          plugin[method].mockImplementation(async () => {})
        }
      })

      it.each<[string, Partial<PostHogSessionReplayNetworkState>]>([
        ['a reset()', { replayActivationGeneration: 2, stopGeneration: 1, lifecycleGeneration: 1 }],
        ['a setup()', { lifecycleGeneration: 1 }],
        ['an automatic stop and start', { replayActivationGeneration: 2, stopGeneration: 1 }],
        ['an opt-out', { replayActive: false, optedOut: true, lifecycleGeneration: 1 }],
        ['another stop', { replayActive: false, explicitlyStopped: true }],
      ])('holds when native reports %s from before it', async (_name, earlier) => {
        const mask = vi.fn((item: any) => item)
        const client = await createShared({ config: { ...PAYLOADS, maskCapturedNetworkRequest: mask } })
        const finishStop = deferStop()
        const stopping = client.stopSessionRecording()
        setNative(earlier)
        setNative({ replayActive: true, optedOut: false, explicitlyStopped: false })
        expect(await requestKinds()).toEqual([])
        expect(mask).not.toHaveBeenCalled()

        finishStop()
        await stopping
        expect(await requestKinds()).toEqual([])
        await client.startSessionRecording()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('holds when the app stops while a reset() is on its way to native', async () => {
        const client = await createShared({ config: PAYLOADS })
        const resetNative = plugin.reset.getMockImplementation()
        let runReset!: () => void
        plugin.reset.mockImplementation(async () => {
          await new Promise<void>((resolve) => (runReset = resolve))
          await resetNative()
        })
        client.reset()
        await waitForExpect(2000, () => expect(plugin.reset).toHaveBeenCalledTimes(1))
        const finishStop = deferStop()
        const stopping = client.stopSessionRecording()
        runReset()
        await waitForExpect(2000, () => expect(nativeState!.lifecycleGeneration).toBe(1))
        expect(await requestKinds()).toEqual([])

        finishStop()
        await stopping
        await client.startSessionRecording()
        client.getSessionId()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      const stops: Array<[string, (client: PostHog) => void]> = [
        [
          'optIn()',
          (client) => {
            void client.optIn()
            void client.stopSessionRecording()
          },
        ],
        [
          'optIn(), with a native state from before it',
          (client) => {
            void client.optIn()
            pushNativeState(nativeState!)
            void client.stopSessionRecording()
          },
        ],
        [
          'a reset() that ends the opt-out',
          (client) => {
            client.reset()
            void client.stopSessionRecording()
          },
        ],
        [
          'optIn(), and before a reset()',
          (client) => {
            void client.optIn()
            void client.stopSessionRecording()
            client.reset()
          },
        ],
        [
          'optIn(), and before another optOut() and optIn()',
          (client) => {
            void client.optIn()
            void client.stopSessionRecording()
            void client.optOut()
            void client.optIn()
          },
        ],
      ]

      const optOutAndStop = async (run: (client: PostHog) => void): Promise<PostHog> => {
        setNative({ replayActive: false, optedOut: true })
        const client = await createShared({ config: PAYLOADS, storedOptOut: true })
        plugin.stopRecording.mockClear()
        run(client)
        return client
      }

      const settleOptIn = async (client: PostHog): Promise<void> => {
        await waitForExpect(2000, () => expect(nativeState!.optedOut).toBe(false))
        await waitForNativeChain(client)
        await flushMacrotasks()
        await waitForNativePluginEvaluation(client)
        await flushMacrotasks()
      }

      it.each(stops)('holds until native has opted in and stopped when it follows %s', async (_name, run) => {
        let finishStop!: () => void
        const client = await optOutAndStop((optedOut) => {
          finishStop = deferStop()
          run(optedOut)
        })
        await waitForExpect(2000, () => expect(nativeState!.optedOut).toBe(false))
        await waitForExpect(2000, () => expect(plugin.stopRecording.mock.calls.length).toBeGreaterThan(1))
        expect(nativeState!.replayActive).toBe(true)
        expect(await requestKinds()).toEqual([])

        finishStop()
        await settleOptIn(client)
        expect(nativeState!.replayActive).toBe(false)
        expect(await requestKinds()).toEqual([])
        await client.startSessionRecording()
        client.getSessionId()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it.each(stops)('follows native again when native refuses it after %s', async (_name, run) => {
        const client = await optOutAndStop((optedOut) => {
          onNativeStop = () => Promise.reject(new Error('bridge'))
          run(optedOut)
        })
        await settleOptIn(client)
        client.getSessionId()
        expect(nativeState!.replayActive).toBe(true)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('ends with a start, also when native still reports the opt-out', async () => {
        pluginMock.isEnabled.mockImplementation(async () => nativeState!.replayActive)
        const startNative = plugin.startRecording.getMockImplementation()
        let runStart!: () => void
        const canStart = new Promise<void>((resolve) => (runStart = resolve))
        plugin.startRecording.mockImplementation(async () => {
          if (!nativeState!.optedOut) {
            await canStart
            await startNative()
          }
        })
        const client = await optOutAndStop((optedOut) => {
          void optedOut.optIn()
          pushNativeState(nativeState!)
          void optedOut.stopSessionRecording()
          void optedOut.startSessionRecording()
        })
        await waitForExpect(2000, () => expect(nativeState!.replayActive).toBe(true))
        await flushMacrotasks()
        expect(await requestKinds()).toEqual(['headers+bodies'])

        runStart()
        await settleOptIn(client)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('does not hold back the other client once its own client has shut down', async () => {
        await createShared({ config: PAYLOADS })
        setNative({ replayActive: false, optedOut: true })
        const leaving = await createShared({ config: HEADERS, storedOptOut: true })
        void leaving.optIn()
        void leaving.stopSessionRecording()
        await shutDown(leaving)
        await settleOptIn(leaving)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      describe('and a start that was already running', () => {
        const deferIsEnabled = (): (() => void) => {
          let answer!: () => void
          pluginMock.isEnabled.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (answer = () => resolve(false)))
          )
          return () => answer()
        }

        // Starts recording from a client that has not set native up, up to its wait for isEnabled().
        const startAndWait = async (client: PostHog): Promise<() => Promise<void>> => {
          const answer = deferIsEnabled()
          const calls = pluginMock.isEnabled.mock.calls.length
          const setups = pluginMock.setup.mock.calls.length
          void client.startSessionRecording()
          await waitForExpect(2000, () => expect(pluginMock.isEnabled).toHaveBeenCalledTimes(calls + 1))
          return async () => {
            answer()
            await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(setups + 1))
            await flushMacrotasks()
          }
        }

        const startingClients: Array<[string, () => Promise<PostHog>]> = [
          ['the only client', () => createShared({ config: PAYLOADS, replay: false })],
          [
            'another client of the project',
            async () => {
              await createShared({ config: PAYLOADS })
              return createShared({ config: PAYLOADS, replay: false })
            },
          ],
          [
            'a client of another project',
            async () => {
              await shutDown(await createShared({ config: PAYLOADS, token: 'other-project' }))
              return createShared({ config: PAYLOADS, replay: false })
            },
          ],
          [
            'a client that brings the first network options after another one was stopped',
            async () => {
              const stopped = await createShared()
              await stopped.stopSessionRecording()
              await shutDown(stopped)
              expect(nativeState!.explicitlyStopped).toBe(true)
              // Both platforms report the current state to a new listener.
              plugin.addSessionReplayNetworkStateListener.mockImplementationOnce(
                (listener: (state: PostHogSessionReplayNetworkState) => void) => {
                  stateListeners.add(listener)
                  listener(nativeState!)
                  return () => stateListeners.delete(listener)
                }
              )
              return createShared({ config: PAYLOADS, replay: false })
            },
          ],
        ]

        it.each(startingClients)('holds until native has stopped, for %s', async (_name, create) => {
          const client = await create()
          const finishStart = await startAndWait(client)
          const finishStop = deferStop()
          const stopping = client.stopSessionRecording()
          await finishStart()
          setNative({ replayActive: true, explicitlyStopped: false })
          expect(await requestKinds()).toEqual([])

          finishStop()
          await stopping
          expect(nativeState!.replayActive).toBe(false)
          expect(await requestKinds()).toEqual([])
          await client.startSessionRecording()
          expect(await requestKinds()).toEqual(['headers+bodies'])
        })

        it.each(startingClients)(
          'ends when the app starts again before native answers, for %s',
          async (_name, create) => {
            const client = await create()
            const finishStart = await startAndWait(client)
            void client.stopSessionRecording()
            const starting = client.startSessionRecording()
            await finishStart()
            await starting
            expect(nativeState!.replayActive).toBe(true)
            expect(await requestKinds()).toEqual(['headers+bodies'])
          }
        )

        it('holds when the app stops while an automatic start sends the minimum duration', async () => {
          remoteConfig = {
            ...PAYLOADS_ON,
            sessionRecording: { ...PAYLOADS_ON.sessionRecording, eventTriggers: ['go'] },
          }
          await createShared({ config: PAYLOADS })
          const client = await createShared({ config: PAYLOADS, push: true })
          let answer!: (applied: boolean) => void
          plugin.setSessionReplayMinimumDuration = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
          try {
            client.capture('go')
            await waitForExpect(2000, () => expect(plugin.setSessionReplayMinimumDuration).toHaveBeenCalledTimes(1))
            const finishStop = deferStop()
            const stopping = client.stopSessionRecording()
            answer(true)
            await waitForExpect(2000, () => expect(plugin.startRecording).toHaveBeenCalledTimes(1))
            await flushMacrotasks()
            expect(nativeState!.replayActive).toBe(true)
            expect(await requestKinds()).toEqual([])

            finishStop()
            await stopping
            expect(await requestKinds()).toEqual([])
          } finally {
            delete plugin.setSessionReplayMinimumDuration
          }
        })

        it('holds back the start of another client only until native answers', async () => {
          const first = await createShared({ config: PAYLOADS })
          const second = await createShared({ config: HEADERS, replay: false })
          const finishStart = await startAndWait(second)
          const finishStop = deferStop()
          const stopping = first.stopSessionRecording()
          await finishStart()
          expect(nativeState!.replayActive).toBe(true)
          expect(await requestKinds()).toEqual([])

          finishStop()
          await stopping
          setNative({ replayActive: true, explicitlyStopped: false, replayActivationGeneration: 9 })
          expect(await requestKinds()).toEqual(['headers'])
        })

        it('holds back an earlier start of another client that waits behind an evaluation', async () => {
          const first = await createShared({ config: PAYLOADS })
          const second = await createShared({ config: HEADERS })
          const finishStop = deferStop()
          let stopping!: Promise<void>
          // Runs right after the SDK's own listener, which queues an evaluation.
          second.onFeatureFlags(() => {
            void second.startSessionRecording()
            stopping = first.stopSessionRecording()
          })
          plugin.startRecording.mockClear()
          await second.reloadFeatureFlagsAsync()
          await waitForExpect(2000, () => expect(plugin.startRecording).toHaveBeenCalledTimes(1))
          await flushMacrotasks()
          expect(nativeState!.replayActive).toBe(true)
          expect(await requestKinds()).toEqual([])

          finishStop()
          await stopping
          expect(await requestKinds()).toEqual([])
          await second.startSessionRecording()
          expect(await requestKinds()).toEqual(['headers'])
        })

        const withGroup = (conditions: object): object => ({
          ...PAYLOADS_ON,
          sessionRecording: {
            ...PAYLOADS_ON.sessionRecording,
            version: 2,
            triggerGroups: [{ id: 'g1', name: 'Group', sampleRate: 1, conditions }],
          },
        })
        const loadConfig = async (client: PostHog, config: object): Promise<void> => {
          remoteConfig = config
          await client.reloadRemoteConfigAsync()
          await flushMacrotasks()
          await waitForNativePluginEvaluation(client)
        }

        it.each<[string, object, (client: PostHog) => Promise<unknown>, (client: PostHog) => unknown]>([
          [
            'the trigger groups',
            withGroup({ matchType: 'all' }),
            (client) => loadConfig(client, withGroup({ matchType: 'any', events: [{ name: 'go' }] })),
            (client) => client.capture('go'),
          ],
          [
            'the project switch',
            PAYLOADS_ON,
            (client) => loadConfig(client, { ...PAYLOADS_ON, sessionRecording: false }),
            (client) => loadConfig(client, PAYLOADS_ON),
          ],
          ['an opt-out', PAYLOADS_ON, (client) => client.optOut(), (client) => client.optIn()],
        ])(
          'holds when %s paused and resumed a recording that another client started before it',
          async (_name, config, pause, resume) => {
            remoteConfig = config
            const recording = await createShared({ config: PAYLOADS, replay: false })
            const stopped = await createShared({ replay: false })
            await recording.startSessionRecording()
            expect(await requestKinds()).toEqual(['headers+bodies'])

            let refuse!: () => void
            onNativeStop = () => new Promise((_resolve, reject) => (refuse = () => reject(new Error('bridge'))))
            const stopping = stopped.stopSessionRecording()
            await waitForExpect(2000, () => expect(refuse).toBeDefined())
            onNativeStop = () => {}
            await pause(recording)
            expect(nativeState!.replayActive).toBe(false)
            plugin.startRecording.mockClear()
            await resume(recording)
            await waitForExpect(2000, () => expect(plugin.startRecording).toHaveBeenCalledTimes(1))
            await flushMacrotasks()
            expect(nativeState!.replayActive).toBe(true)
            expect(await requestKinds()).toEqual([])

            refuse()
            await stopping
            expect(await requestKinds()).toEqual(['headers+bodies'])
          }
        )

        it.each([
          ['before', true],
          ['after', false],
        ])(
          'holds when another client was stopped %s it and native answers that one first',
          async (_name, otherFirst) => {
            nativeState = { ...IOS_STATE, replayActive: false, replayActivationGeneration: 0 }
            const client = await createShared({ config: PAYLOADS, replay: false })
            const other = await createShared({ replay: false })
            const finishStart = await startAndWait(client)
            // Native ignores a stop before setup(), which then starts the recorder.
            plugin.stopRecording.mockImplementationOnce(async () => {})
            pluginMock.setup.mockImplementationOnce(async () =>
              setNative({ replayActive: true, replayActivationGeneration: 1, lifecycleGeneration: 1 })
            )
            let runStart!: () => void
            plugin.startRecording.mockImplementationOnce(() => new Promise<void>((resolve) => (runStart = resolve)))

            const stoppingOther = otherFirst ? other.stopSessionRecording() : undefined
            const stopping = client.stopSessionRecording()
            await (stoppingOther ?? other.stopSessionRecording())
            await finishStart()
            expect(nativeState!.replayActive).toBe(true)
            expect(await requestKinds()).toEqual([])

            runStart()
            await stopping
            expect(await requestKinds()).toEqual([])
            await client.startSessionRecording()
            expect(await requestKinds()).toEqual(['headers+bodies'])
          }
        )
      })

      const passTimeWithoutAnswer = async (run: () => unknown): Promise<void> => {
        const stops = plugin.stopRecording.mock.calls.length
        vi.useFakeTimers()
        try {
          run()
          await vi.advanceTimersByTimeAsync(60_000)
        } finally {
          vi.useRealTimers()
        }
        expect(plugin.stopRecording.mock.calls.length).toBeGreaterThan(stops)
        expect(nativeState!.replayActive).toBe(true)
      }

      it.each([
        ['native has stopped', false, []],
        ['native refuses it', true, ['headers+bodies']],
      ])('holds however long native takes, until %s', async (_name, refuses, expected) => {
        const client = await createShared({ config: PAYLOADS })
        let answer!: () => void
        onNativeStop = () =>
          new Promise((resolve, reject) => (answer = refuses ? () => reject(new Error('bridge')) : resolve))
        await passTimeWithoutAnswer(() => client.stopSessionRecording())
        setNative({ replayActive: true, explicitlyStopped: false, replayActivationGeneration: 9 })
        expect(await requestKinds()).toEqual([])

        answer()
        await waitForNativePluginEvaluation(client)
        expect(await requestKinds()).toEqual(expected)
      })

      it('holds however long native takes after an optIn()', async () => {
        const client = await optOutAndStop(() => {})
        const finishStop = deferStop()
        await passTimeWithoutAnswer(() => {
          void client.optIn()
          void client.stopSessionRecording()
        })
        setNative({ replayActive: true, explicitlyStopped: false, replayActivationGeneration: 9 })
        expect(await requestKinds()).toEqual([])

        finishStop()
        await settleOptIn(client)
        expect(nativeState!.replayActive).toBe(false)
        expect(await requestKinds()).toEqual([])
      })

      describe('of an automatic stop', () => {
        let flagOn: boolean

        beforeEach(() => {
          flagOn = true
          const answerOthers = globalThis.fetch
          globalThis.fetch = (async (input: any, init: any) =>
            String(input).includes('/flags')
              ? new Response(JSON.stringify({ featureFlags: { beta: flagOn } }), { headers: JSON_HEADERS })
              : answerOthers(input, init)) as typeof fetch
        })

        const turnFlag = async (client: PostHog, on: boolean): Promise<void> => {
          flagOn = on
          await client.reloadFeatureFlagsAsync()
        }
        const turnProject = async (client: PostHog, on: boolean): Promise<void> => {
          remoteConfig = on ? PAYLOADS_ON : { ...PAYLOADS_ON, sessionRecording: false }
          await client.reloadRemoteConfigAsync()
        }

        it.each([
          ['the linked flag', true, turnFlag],
          ['the project, for a recording the app started', false, turnProject],
        ])('resumes the recording after a late answer, turned off and on by %s', async (_name, replay, turn) => {
          if (replay) {
            remoteConfig = { ...PAYLOADS_ON, sessionRecording: { ...PAYLOADS_ON.sessionRecording, linkedFlag: 'beta' } }
          }
          const client = await createShared({ config: PAYLOADS, replay, preloadFlags: true })
          if (!replay) {
            await client.startSessionRecording()
          }
          const finishStop = deferStop()
          await passTimeWithoutAnswer(() => turn(client, false))
          finishStop()
          await waitForNativePluginEvaluation(client)
          expect(nativeState!.replayActive).toBe(false)

          plugin.startRecording.mockClear()
          await turn(client, true)
          await flushMacrotasks()
          await waitForNativePluginEvaluation(client)
          expect(plugin.startRecording).toHaveBeenCalledTimes(1)
          expect(await requestKinds()).toEqual(['headers+bodies'])
        })
      })

      it('lasts until native answers when its client shuts down', async () => {
        await createShared({ config: PAYLOADS })
        const leaving = await createShared({ config: HEADERS })
        let refuse!: () => void
        onNativeStop = () => new Promise((_resolve, reject) => (refuse = () => reject(new Error('bridge'))))
        const stopping = leaving.stopSessionRecording()
        await shutDown(leaving)
        expect(nativeState!.replayActive).toBe(true)
        expect(await requestKinds()).toEqual([])

        refuse()
        await stopping
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('holds when its client has not loaded its storage yet', async () => {
        await createShared({ config: PAYLOADS })
        let load!: () => void
        const loaded = new Promise<null>((resolve) => (load = () => resolve(null)))
        const client = new PostHogClient('shared-project', {
          host: HOST,
          customStorage: { getItem: () => loaded, setItem: async () => {} },
          preloadFeatureFlags: false,
          captureAppLifecycleEvents: false,
        })
        clients.push(client)
        const stopping = client.stopSessionRecording()
        expect(await requestKinds()).toEqual([])
        load()
        await stopping
        expect(plugin.stopRecording).toHaveBeenCalledTimes(1)
        expect(await requestKinds()).toEqual([])
      })

      it('is not one of a disabled client', async () => {
        await createShared({ config: PAYLOADS })
        const disabled = new PostHogClient('shared-project', { host: HOST, persistence: 'memory', disabled: true })
        clients.push(disabled)
        const respond = startRequest()
        await disabled.stopSessionRecording()
        await respond()
        expect(appRecords()).toHaveLength(1)
      })

      it('does not hold back a client that brings the first network options and starts after it', async () => {
        const first = await createShared()
        const finishStop = deferStop()
        const stopping = first.stopSessionRecording()
        await createShared({ config: PAYLOADS })
        expect(await requestKinds()).toEqual(['headers+bodies'])
        finishStop()
        await stopping
      })
    })

    describe('globals that cannot be patched', () => {
      const restores: Array<() => void> = []
      const WARNING = 'Session replay network capture failed to start'

      const lockFetch = (): void => {
        const unlocked = globalThis.fetch
        const define = (writable: boolean): void => {
          Object.defineProperty(globalThis, 'fetch', {
            value: unlocked,
            writable,
            configurable: true,
            enumerable: true,
          })
        }
        define(false)
        restores.push(() => define(true))
      }
      const lockXhr = (lock: (proto: XMLHttpRequest) => void): void => {
        class LockedXMLHttpRequest extends CompletingXMLHttpRequest {}
        lock(LockedXMLHttpRequest.prototype as unknown as XMLHttpRequest)
        globalThis.XMLHttpRequest = LockedXMLHttpRequest as unknown as typeof XMLHttpRequest
      }
      const locks: Array<[string, () => void]> = [
        ['a read-only fetch', lockFetch],
        ['a frozen XMLHttpRequest prototype', () => lockXhr((proto) => Object.freeze(proto))],
        [
          'a read-only XMLHttpRequest send()',
          () => lockXhr((proto) => Object.defineProperty(proto, 'send', { value: proto.send, writable: false })),
        ],
        // Takes the new methods, but not the marker that says whose they are.
        [
          'a sealed XMLHttpRequest prototype',
          () =>
            lockXhr((proto) => {
              for (const method of ['open', 'setRequestHeader', 'send', 'abort'] as const) {
                Object.defineProperty(proto, method, { value: proto[method], writable: true, configurable: true })
              }
              Object.seal(proto)
            }),
        ],
      ]

      let warn: ReturnType<typeof vi.spyOn>
      const warnings = (): unknown[] => warn.mock.calls.filter((args) => args.join(' ').includes(WARNING))

      beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      })

      afterEach(() => {
        restores.splice(0).forEach((restore) => restore())
        warn.mockRestore()
      })

      it.each(locks)('do not stop the client or native setup(): %s', async (_name, lock) => {
        lock()
        const { fetch: appFetch } = globalThis
        const { open, setRequestHeader, send, abort } = XMLHttpRequest.prototype
        await createShared({ config: PAYLOADS })
        expect(sentNetworkTelemetry()).toEqual([false])
        expect(pluginMock.setup.mock.lastCall![2].sessionReplay.sdkReplayConfig.networkCaptureOffLocally).toBe(false)
        expect(warnings()).toHaveLength(1)
        expect(stateListeners.size).toBe(0)
        expect(globalThis.fetch).toBe(appFetch)
        const proto = XMLHttpRequest.prototype
        expect([proto.open, proto.setRequestHeader, proto.send, proto.abort]).toEqual([
          open,
          setRequestHeader,
          send,
          abort,
        ])
        expect(await requestKinds()).toEqual([])

        await createShared({ config: HEADERS })
        expect(sentNetworkTelemetry()).toEqual([false, false])
        expect(warnings()).toHaveLength(1)
      })

      it('do not stop native setup() when capture starts with it', async () => {
        await shutDown(await createShared())
        lockFetch()
        await createShared({ config: HEADERS, token: 'other-project' })
        expect(sentNetworkTelemetry()).toEqual([true, false])
        expect(warnings()).toHaveLength(1)
        expect(stateListeners.size).toBe(0)
      })

      it('do not stop the client or a later native setup() when the app locks them after capture started', async () => {
        await createShared({ config: PAYLOADS })
        await shutDown(await createShared({ config: PAYLOADS }))
        lockFetch()
        await createShared({ config: PAYLOADS, token: 'other-project' })
        expect(sentNetworkTelemetry()).toEqual([false, false, false])
        expect(warnings()).toHaveLength(1)
        expect(await requestKinds()).toEqual([])
      })

      it('do not make shutdown() fail when the app locks them after capture started', async () => {
        const client = await createShared({ config: PAYLOADS })
        lockFetch()
        await shutDown(client)
        expect(stateListeners.size).toBe(0)
        expect(await requestKinds()).toEqual([])
      })

      it('keep native network recording off while a live client has a mask callback', async () => {
        lockFetch()
        const masking = await createShared({ config: MASK })
        await createShared()
        expect(sentNetworkTelemetry()).toEqual([false, false])

        await shutDown(masking)
        await createShared()
        expect(sentNetworkTelemetry()).toEqual([false, false, true])
      })
    })

    describe('a client of another project', () => {
      it('changes nothing while native belongs to this one', async () => {
        await createShared({ config: PAYLOADS })
        const other = await createShared({ config: MASK, token: 'other-project' })
        await other.startSessionRecording()
        expect(pluginMock.setup).toHaveBeenCalledTimes(1)
        expect((await request()).map(({ item }) => item.name)).toEqual([APP_URL])
        await shutDown(other)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('records nothing before its own setup() while native still runs for this one', async () => {
        await shutDown(await createShared({ config: PAYLOADS }))
        const other = await createShared({ config: PAYLOADS, replay: false, token: 'other-project' })
        expect(stateListeners.size).toBe(0)
        expect(await request()).toEqual([])

        await other.startSessionRecording()
        const records = await request()
        expect(records.map(({ sessionId }) => sessionId)).toEqual([other.getSessionId()])
      })

      it('does not keep a client of this one from recording before its own setup()', async () => {
        await shutDown(await createShared({ config: PAYLOADS }))
        pluginMock.isEnabled.mockImplementationOnce(() => new Promise(() => {}))
        await createShared({ config: PAYLOADS })
        expect(sentNetworkTelemetry()).toHaveLength(1)
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it.each<[string, PostHogSessionReplayConfig, string[]]>([
        ['with network options', HEADERS, ['headers']],
        ['without network options', {}, []],
      ])('replaces capture once it owns native, %s', async (_name, config, kinds) => {
        await createShared({ config: MASK })
        const second = await createShared({ config: PAYLOADS })
        await shutDown(second)
        const other = await createShared({ config, token: 'other-project' })
        expect(sentNetworkTelemetry()).toEqual([false, false, false])
        expect(stateListeners.size).toBe(kinds.length)

        const records = await request()
        expect(records.map(({ item }) => item.name)).toEqual(kinds.map(() => APP_URL))
        expect(records.map(({ sessionId }) => sessionId)).toEqual(kinds.map(() => other.getSessionId()))
        expect(await requestKinds()).toEqual(kinds)
      })
    })

    describe('a mask callback while native runs for another project', () => {
      const FIRST = 'shared-project'
      const OTHER = 'other-project'
      const TIMING_OFF = { ...PAYLOADS_ON, capturePerformance: { network_timing: false } }
      const turnOff = vi.fn()
      // Like the native SDKs, which keep the project of the first setup() until the process ends.
      let native: { project?: string; recordsNetwork: boolean }

      const applySetup = (projectToken: string, config: any): object | null => {
        const { captureNetworkTelemetry, networkCaptureOffLocally } = config.sessionReplay.sdkReplayConfig
        native.project ??= projectToken
        if (native.project === projectToken) {
          native.recordsNetwork = captureNetworkTelemetry
          return null
        }
        native.recordsNetwork &&= !networkCaptureOffLocally
        return { projectMismatch: true, recordsNetwork: native.recordsNetwork }
      }
      const answerSetupLater = (): (() => Promise<void>) => {
        let answer!: () => void
        pluginMock.setup.mockImplementationOnce((_sessionId, { projectToken }, config) => {
          const result = applySetup(projectToken, config)
          return new Promise((resolve) => (answer = () => resolve(result)))
        })
        return async () => {
          answer()
          await flushMacrotasks()
        }
      }
      const addMaskClient = (token: string): Promise<PostHog> => createShared({ config: MASK, replay: false, token })
      const warnings = (): string[] => vi.mocked(console.warn).mock.calls.map(([message]) => String(message))
      const notApplied = [expect.stringContaining("maskCapturedNetworkRequest doesn't apply")]
      const nothingRecorded = [expect.stringContaining('Native network recording is off')]

      beforeEach(() => {
        native = { recordsNetwork: false }
        pluginMock.setup.mockImplementation(async (_sessionId, { projectToken }, config) =>
          applySetup(projectToken, config)
        )
        turnOff.mockReset().mockImplementation(async () => {
          native.recordsNetwork = false
          return true
        })
        Object.assign(pluginMock, { turnOffNetworkRecording: turnOff })
        vi.spyOn(console, 'warn').mockImplementation(() => {})
      })

      afterEach(() => {
        delete (pluginMock as { turnOffNetworkRecording?: unknown }).turnOffNetworkRecording
        pluginMock.setup.mockImplementation(async () => {})
        vi.mocked(console.warn).mockRestore()
      })

      const switchProject = async (cachedConfig: object = TIMING_OFF): Promise<PostHog> => {
        await shutDown(await createShared({ token: FIRST }))
        return createShared({ token: OTHER, cachedConfig })
      }

      describe.each([
        ['the project that native runs', FIRST],
        ['the project that called setup() last', OTHER],
      ])('of a client of %s', (_project, token) => {
        it.each([
          ['off', TIMING_OFF],
          ['on', PAYLOADS_ON],
        ])('turns native network recording off when the remote setting is %s', async (_name, cachedConfig) => {
          await switchProject(cachedConfig)
          expect(native).toEqual({ project: FIRST, recordsNetwork: true })

          await addMaskClient(token)
          expect(turnOff).toHaveBeenCalledTimes(1)
          expect(native.recordsNetwork).toBe(false)
          expect(stateListeners.size).toBe(0)
          expect(warnings()).toEqual(nothingRecorded)

          await addMaskClient(token)
          expect(turnOff).toHaveBeenCalledTimes(1)
          expect(warnings()).toEqual(nothingRecorded)
        })

        it('warns when native refuses', async () => {
          turnOff.mockImplementation(async () => false)
          await switchProject()
          await addMaskClient(token)
          expect(warnings()).toEqual(notApplied)
          expect(stateListeners.size).toBe(0)
        })

        it('turns it off when it joins while setup() is still running', async () => {
          await shutDown(await createShared({ token: FIRST }))
          const answer = answerSetupLater()
          // Native answers its calls in order.
          let answerTurnOff!: (isOff: boolean) => void
          turnOff.mockImplementation(() => {
            native.recordsNetwork = false
            return new Promise((resolve) => (answerTurnOff = resolve))
          })
          await createShared({ token: OTHER, cachedConfig: TIMING_OFF })
          await addMaskClient(token)
          await answer()
          answerTurnOff(true)
          await flushMacrotasks()
          expect(native.recordsNetwork).toBe(false)
          expect(stateListeners.size).toBe(0)
          expect(warnings()).toEqual(nothingRecorded)
        })

        it('turns it off after a setup() that failed', async () => {
          await shutDown(await createShared({ token: FIRST }))
          pluginMock.setup.mockImplementationOnce(() => Promise.reject(new Error('bridge')))
          await createShared({ token: OTHER, cachedConfig: TIMING_OFF })
          await addMaskClient(token)
          expect(native.recordsNetwork).toBe(false)
        })

        it.each([
          ['before any setup()', false],
          ['after a setup() of the other project', true],
        ])('turns it off after a JS reload, %s', async (_name, setsUp) => {
          native = { project: FIRST, recordsNetwork: true }
          if (setsUp) {
            await createShared({ token: OTHER, cachedConfig: TIMING_OFF })
          }
          await addMaskClient(token)
          expect(native.recordsNetwork).toBe(false)
          expect(warnings()).toEqual(setsUp ? nothingRecorded : [])
        })
      })

      it('warns after a JS reload when native refuses, once setup() has said that native records', async () => {
        turnOff.mockImplementation(async () => false)
        native = { project: FIRST, recordsNetwork: true }
        const early = await addMaskClient(OTHER)
        expect(warnings()).toEqual([])
        await shutDown(early)

        await createShared({ token: OTHER, cachedConfig: TIMING_OFF })
        await addMaskClient(OTHER)
        expect(warnings()).toEqual(notApplied)
      })

      it('does not warn for a client that shut down before native refused', async () => {
        let refuse!: (isOff: boolean) => void
        turnOff.mockImplementation(() => new Promise((resolve) => (refuse = resolve)))
        await switchProject()
        await shutDown(await addMaskClient(OTHER))
        refuse(false)
        await flushMacrotasks()
        expect(warnings()).toEqual([])
      })

      it('changes nothing when native does not record', async () => {
        await shutDown(await createShared({ token: FIRST, config: { captureNetworkTelemetry: false } }))
        await createShared({ token: OTHER })
        await addMaskClient(FIRST)
        await addMaskClient(OTHER)
        expect(turnOff).not.toHaveBeenCalled()
        expect(warnings()).toEqual([])
      })

      it('is not affected by the answer to an older setup()', async () => {
        await shutDown(await createShared({ token: FIRST }))
        const answer = answerSetupLater()
        await shutDown(await createShared({ token: OTHER, cachedConfig: TIMING_OFF }))
        await createShared({ token: FIRST, config: { captureNetworkTelemetry: false } })
        await answer()
        await addMaskClient(FIRST)
        expect(turnOff).not.toHaveBeenCalled()
      })

      it('keeps native network recording off when setup() of another project follows', async () => {
        await addMaskClient(OTHER)
        await createShared({ token: FIRST })
        expect(native).toEqual({ project: FIRST, recordsNetwork: false })
        expect(pluginMock.setup.mock.lastCall![2].sessionReplay.sdkReplayConfig.networkCaptureOffLocally).toBe(true)
        expect(stateListeners.size).toBe(0)
      })

      it.each<[string, PostHogSessionReplayConfig, boolean]>([
        ['captureNetworkHeaders', HEADERS, true],
        ['captureNetworkBodies', { captureNetworkBodies: true }, true],
        ['captureNetworkTelemetry false', { captureNetworkTelemetry: false }, false],
        ['a mask callback', MASK, false],
      ])('is a reason to turn it off, a headers or bodies option is not: %s', async (_name, config, recordsNetwork) => {
        const baseFetch = globalThis.fetch
        await shutDown(await createShared({ token: FIRST }))
        await createShared({ token: OTHER, config })
        expect(native).toEqual({ project: FIRST, recordsNetwork })
        expect(sentNetworkTelemetry()).toEqual([true, false])
        // Native refuses the records of JS capture then.
        expect(stateListeners.size).toBe(0)
        expect(globalThis.fetch).toBe(baseFetch)
      })

      it('lets JS capture start again once its project runs', async () => {
        const other = await switchProject()
        await shutDown(other)
        await shutDown(await createShared({ token: OTHER, config: HEADERS }))
        await createShared({ token: FIRST, config: HEADERS })
        expect(stateListeners.size).toBe(1)
        expect(await requestKinds()).toEqual(['headers'])
      })

      describe('that app code set up on iOS', () => {
        const optionsNotApplied = [expect.stringContaining("don't apply, because app code set up PostHogSDK.shared")]

        beforeEach(() => {
          turnOff.mockImplementation(async () => false)
          pluginMock.setup.mockImplementation(async () => ({ networkCaptureApplied: false }))
        })

        it.each([
          ['another project', OTHER],
          ['the same project', FIRST],
        ])('warns for a live client of %s, once', async (_name, token) => {
          await addMaskClient(token)
          await createShared({ token: FIRST })
          expect(warnings()).toEqual(notApplied)
          expect(stateListeners.size).toBe(0)

          await createShared({ token: FIRST })
          expect(pluginMock.setup).toHaveBeenCalledTimes(2)
          expect(warnings()).toEqual(notApplied)
        })

        it.each([
          ['captureNetworkTelemetry off', { captureNetworkTelemetry: false }, []],
          ['JS network options', HEADERS, optionsNotApplied],
        ])('warns for a client that joins after a setup() with %s', async (_name, config, before) => {
          await createShared({ token: FIRST, config })
          expect(warnings()).toEqual(before)
          expect(stateListeners.size).toBe(0)
          await addMaskClient(OTHER)
          expect(turnOff).toHaveBeenCalledTimes(1)
          expect(warnings()).toEqual([...before, ...notApplied])
        })

        it('warns once for a client that joins while setup() is still running', async () => {
          let answer!: (result: object) => void
          pluginMock.setup.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
          let refuse!: (isOff: boolean) => void
          turnOff.mockImplementation(() => new Promise((resolve) => (refuse = resolve)))
          await createShared({ token: FIRST })
          await addMaskClient(OTHER)
          answer({ networkCaptureApplied: false })
          await flushMacrotasks()
          refuse(false)
          await flushMacrotasks()
          expect(warnings()).toEqual(notApplied)
        })

        it('never says that recording is off, also after an earlier setup() that the plugin owned', async () => {
          pluginMock.setup.mockImplementationOnce(async () => null)
          await addMaskClient(OTHER)
          await createShared({ token: FIRST, replay: false, push: true })
          const second = await createShared({ token: FIRST, replay: false, push: true })
          expect(warnings()).toEqual(notApplied)
          await second.startSessionRecording()
          expect(pluginMock.setup).toHaveBeenCalledTimes(2)
          expect(warnings()).toEqual(notApplied)
        })

        it('warns once for a client that calls setup() itself, also when another one follows', async () => {
          const first = await createShared({ token: FIRST, config: MASK })
          expect(warnings()).toEqual(optionsNotApplied)
          await createShared({ token: FIRST })
          expect(warnings()).toEqual(optionsNotApplied)
          expect(first).toBeDefined()
        })

        it('warns once for a client that native refused before its own setup()', async () => {
          await shutDown(await createShared({ token: FIRST }))
          let enable!: (isEnabled: boolean) => void
          pluginMock.isEnabled.mockImplementationOnce(() => new Promise((resolve) => (enable = resolve)))
          await createShared({ token: FIRST, config: MASK })
          expect(warnings()).toEqual(notApplied)
          enable(true)
          await flushMacrotasks()
          expect(pluginMock.setup).toHaveBeenCalledTimes(2)
          expect(warnings()).toEqual(notApplied)
        })
      })

      it.each([
        ['after the other project got it off', true],
        ['while both wait for native', false],
      ])('starts JS capture for a client of the recorded project, %s', async (_name, isLater) => {
        const answers: Array<() => void> = []
        turnOff.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(true))))
        await createShared({ token: FIRST })
        await addMaskClient(OTHER)
        if (isLater) {
          answers[0]()
          await flushMacrotasks()
        }
        await addMaskClient(FIRST)
        answers.forEach((answer) => answer())
        await flushMacrotasks()
        expect(stateListeners.size).toBe(1)
        expect((await request()).map(({ item }) => item.name)).toEqual([`${APP_URL}?masked`])
      })

      it('starts no JS capture for it when the client that records has network recording off', async () => {
        await createShared({ token: FIRST, config: { captureNetworkTelemetry: false } })
        await addMaskClient(OTHER)
        await addMaskClient(FIRST)
        expect(stateListeners.size).toBe(0)
      })

      describe('that leaves a replay without network requests', () => {
        it('is told again once native recorded in between', async () => {
          await shutDown(await createShared({ token: FIRST }))
          await shutDown(await addMaskClient(OTHER))
          expect(warnings()).toEqual(nothingRecorded)

          await createShared({ token: FIRST })
          expect(native.recordsNetwork).toBe(true)
          await addMaskClient(OTHER)
          expect(warnings()).toEqual([...nothingRecorded, ...nothingRecorded])
        })

        it('is told after the client with the callback shut down', async () => {
          let answer!: (isOff: boolean) => void
          turnOff.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
          await shutDown(await createShared({ token: FIRST }))
          await shutDown(await addMaskClient(FIRST))
          answer(true)
          await flushMacrotasks()
          expect(warnings()).toEqual(nothingRecorded)
        })

        it.each([
          ['joins first', true],
          ['joins later', false],
        ])('is told once when it %s', async (_name, isFirst) => {
          if (isFirst) {
            await addMaskClient(OTHER)
          }
          const recording = await createShared({ token: FIRST })
          if (!isFirst) {
            await addMaskClient(OTHER)
          }
          expect(warnings()).toEqual(nothingRecorded)

          await shutDown(recording)
          await createShared({ token: FIRST })
          expect(native.recordsNetwork).toBe(false)
          expect(warnings()).toEqual(nothingRecorded)
        })

        it.each([
          ['captureNetworkTelemetry is off', { captureNetworkTelemetry: false }, 0],
          ['JS capture records', HEADERS, 1],
        ])('is not told when %s', async (_name, config, captures) => {
          await addMaskClient(OTHER)
          await createShared({ token: FIRST, config })
          expect(stateListeners.size).toBe(captures)
          expect(warnings()).toEqual([])
        })

        it('is not told when JS capture of an earlier client records', async () => {
          await createShared({ token: FIRST, config: HEADERS })
          await addMaskClient(OTHER)
          await createShared({ token: FIRST })
          expect(sentNetworkTelemetry()).toEqual([false, false])
          expect(stateListeners.size).toBe(1)
          expect(warnings()).toEqual([])
        })

        it('is not told when native refuses while setup() is still running', async () => {
          turnOff.mockImplementation(async () => false)
          await shutDown(await createShared({ token: FIRST }))
          const answer = answerSetupLater()
          await createShared({ token: OTHER, cachedConfig: TIMING_OFF })
          await addMaskClient(OTHER)
          await answer()
          expect(native.recordsNetwork).toBe(true)
          expect(warnings()).toEqual(notApplied)
        })

        it('is not told when a mask callback of the same project is a reason too', async () => {
          pluginMock.isReplayNetworkCaptureSupported.mockImplementation(() => false)
          await addMaskClient(OTHER)
          await addMaskClient(FIRST)
          await createShared({ token: FIRST })
          expect(native.recordsNetwork).toBe(false)
          expect(warnings().filter((message) => message.includes('Native network recording is off'))).toEqual([])
        })

        it.each([
          ['joins first', true],
          ['joins later', false],
        ])('is told only once the app starts the replay when it %s', async (_name, isFirst) => {
          if (isFirst) {
            await addMaskClient(OTHER)
          }
          const recording = await createShared({ token: FIRST, replay: false, push: true })
          if (!isFirst) {
            await addMaskClient(OTHER)
          }
          expect(native).toEqual({ project: FIRST, recordsNetwork: false })
          expect(warnings()).toEqual([])

          await recording.startSessionRecording()
          expect(pluginMock.setup).toHaveBeenCalledTimes(1)
          expect(warnings()).toEqual(nothingRecorded)
        })

        it.each([
          ['is told', 'recorded before', false, 1],
          ['is not told after a JS reload', 'can have recorded before', true, 0],
        ])('%s when the setup() of its own client turns off what %s', async (_name, _before, reloaded, count) => {
          if (reloaded) {
            native = { project: FIRST, recordsNetwork: true }
          } else {
            await shutDown(await createShared({ token: FIRST }))
          }
          turnOff.mockImplementation(() => new Promise(() => {}))
          await createShared({ token: OTHER, config: MASK })
          expect(native).toEqual({ project: FIRST, recordsNetwork: false })
          expect(warnings()).toEqual(nothingRecorded.slice(0, count))
        })
      })

      it('keeps the one JS capture that a client installed before its setup() failed', async () => {
        await shutDown(await createShared({ token: FIRST }))
        pluginMock.setup.mockImplementationOnce(() => Promise.reject(new Error('bridge')))
        await createShared({ token: FIRST, config: HEADERS })
        await addMaskClient(FIRST)
        expect(native.recordsNetwork).toBe(false)
        expect(stateListeners.size).toBe(1)
        expect((await request()).map(({ item }) => item.name)).toEqual([`${APP_URL}?masked`])
      })

      it('leaves an older plugin, which does not answer setup(), as it is', async () => {
        await shutDown(await createShared({ token: FIRST }))
        pluginMock.setup.mockImplementationOnce(async () => {})
        await createShared({ token: OTHER, cachedConfig: TIMING_OFF })
        await addMaskClient(OTHER)
        expect(turnOff).not.toHaveBeenCalled()
        expect(warnings()).toEqual([])
      })

      it('does not start JS capture for a client that never controls native, until its project runs', async () => {
        await shutDown(await switchProject())
        await createShared({ token: OTHER, config: HEADERS, replay: false })
        expect(stateListeners.size).toBe(0)
        expect(warnings()).toEqual([])

        await createShared({ token: FIRST, config: HEADERS })
        expect(await requestKinds()).toEqual(['headers'])
      })
    })

    describe('a command of a client that does not record', () => {
      const commands: Array<
        [string, (client: PostHog) => unknown, Partial<PostHogSessionReplayNetworkState>, string[]]
      > = [
        ['reset()', (client) => client.reset(), { lifecycleGeneration: 1 }, ['headers']],
        ['optOut()', (client) => client.optOut(), { replayActive: false, optedOut: true, lifecycleGeneration: 1 }, []],
        [
          'stopSessionRecording()',
          (client) => client.stopSessionRecording(),
          { replayActive: false, explicitlyStopped: true, stopGeneration: 1 },
          [],
        ],
      ]

      it.each(commands)('stops capture at once, then follows native: %s', async (_name, run, after, kinds) => {
        const first = await createShared({ config: PAYLOADS })
        await createShared({ config: HEADERS })
        expect(await requestKinds()).toEqual(['headers'])
        const respond = startRequest()

        void run(first)
        const during = fetch(APP_URL)
        nativeState = { ...IOS_STATE, ...after }
        await flushMacrotasks()
        await flushMacrotasks()
        await respond()
        await (await during).text()
        await flushMacrotasks()
        expect(appRecords()).toEqual([])
        expect(await requestKinds()).toEqual(kinds)
      })

      it.each<[string, (client: PostHog) => Promise<unknown>]>([
        ['reset()', async (client) => client.reset()],
        ['optOut()', (client) => client.optOut()],
        [
          'optOut() and optIn()',
          async (client) => {
            await client.optOut()
            await client.optIn()
          },
        ],
        [
          'reset() right before its shutdown()',
          async (client) => {
            client.reset()
            await shutDown(client)
          },
        ],
        [
          'optOut() right before its shutdown()',
          async (client) => {
            void client.optOut()
            await shutDown(client)
          },
        ],
      ])('does not leave capture off when native never got it: %s', async (_name, run) => {
        await createShared({ config: PAYLOADS })
        const other = await createShared({ replay: false })
        await run(other)
        await flushMacrotasks()
        await flushMacrotasks()
        const plugin = OptionalReactNativePlugin as any
        expect(plugin.reset).not.toHaveBeenCalled()
        expect(plugin.setOptOut).toHaveBeenCalledTimes(1)
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      const WAITS_FOR_EVENT = {
        ...PAYLOADS_ON,
        sessionRecording: { ...PAYLOADS_ON.sessionRecording, eventTriggers: ['go'] },
      }

      it('does not hold back a client that is created after a stop native was not set up for', async () => {
        remoteConfig = WAITS_FOR_EVENT
        nativeState = null
        const first = await createShared({ config: PAYLOADS })
        await first.stopSessionRecording()
        expect(pluginMock.setup).not.toHaveBeenCalled()

        remoteConfig = PAYLOADS_ON
        nativeState = IOS_STATE
        await createShared({ config: HEADERS })
        expect(await requestKinds()).toEqual(['headers'])
      })

      it('does not hold back a recording that starts after a stop native ignored', async () => {
        remoteConfig = WAITS_FOR_EVENT
        nativeState = { ...IOS_STATE, replayActive: false, replayActivationGeneration: 0 }
        const recording = await createShared({ config: PAYLOADS, push: true })
        const other = await createShared({ replay: false })
        await other.stopSessionRecording()
        expect(await requestKinds()).toEqual([])

        recording.capture('go')
        nativeState = IOS_STATE
        await flushMacrotasks()
        expect(await requestKinds()).toEqual(['headers+bodies'])
      })

      it('holds an older native state while its stop is on its way, but not a client that starts meanwhile', async () => {
        const first = await createShared({ config: PAYLOADS })
        let finishStop!: () => void
        const plugin = OptionalReactNativePlugin as any
        plugin.stopRecording.mockImplementationOnce(() => new Promise<void>((resolve) => (finishStop = resolve)))
        const stopping = first.stopSessionRecording()
        pushNativeState(IOS_STATE)
        expect(await requestKinds()).toEqual([])

        await createShared({ config: HEADERS })
        expect(await requestKinds()).toEqual(['headers'])
        finishStop()
        await stopping
      })

      it('follows native after a refused start and a refused stop', async () => {
        await createShared({ config: PAYLOADS })
        const other = await createShared({ replay: false })
        const plugin = OptionalReactNativePlugin as any
        plugin.stopRecording.mockRejectedValueOnce(new Error('bridge'))
        await other.stopSessionRecording()
        expect(await requestKinds()).toEqual(['headers+bodies'])

        setNative({ replayActive: false, explicitlyStopped: true, stopGeneration: 1 })
        expect(await requestKinds()).toEqual([])
        pluginMock.setup.mockRejectedValueOnce(new Error('bridge'))
        nativeState = { ...IOS_STATE, stopGeneration: 1, replayActivationGeneration: 2 }
        await other.startSessionRecording()
        await flushMacrotasks()
        // The start took over the settings, which have no payload options.
        expect(await requestKinds()).toEqual(['timing'])
      })
    })

    describe('session of a record', () => {
      it('is the one native has, not the one of the client whose settings apply', async () => {
        const first = await createShared({ config: PAYLOADS })
        const second = await createShared({ config: PAYLOADS })
        const nativeSession = second.getSessionId()
        await shutDown(second)
        expect(first.getSessionId()).not.toBe(nativeSession)
        expect((await request())[0].sessionId).toBe(nativeSession)

        await first.startSessionRecording(false)
        const plugin = OptionalReactNativePlugin as any
        expect(plugin.startSession).toHaveBeenLastCalledWith(first.getSessionId())
        expect((await request())[0].sessionId).toBe(first.getSessionId())
      })

      it('is the one given to setup() while that is still running', async () => {
        await createShared({ config: PAYLOADS })
        pluginMock.setup.mockImplementationOnce(() => new Promise(() => {}))
        const second = await createShared({ config: PAYLOADS })
        expect((await request())[0].sessionId).toBe(second.getSessionId())
      })

      it('has no record after resetSessionId(), until the next one starts', async () => {
        const client = await createShared({ config: PAYLOADS })
        client.resetSessionId()
        expect(await requestKinds()).toEqual([])
        const next = client.getSessionId()
        expect((await request())[0].sessionId).toBe(next)
      })

      it('is the one of the client before native got any', async () => {
        pluginMock.isEnabled.mockImplementationOnce(() => new Promise(() => {}))
        const client = await createShared({ config: PAYLOADS })
        expect(pluginMock.setup).not.toHaveBeenCalled()
        const sessionId = client.getSessionId()
        pushNativeState(IOS_STATE)
        expect((await request())[0].sessionId).toBe(sessionId)
      })

      it('stays the one the request started in when the session rotates meanwhile', async () => {
        const client = await createShared({ config: PAYLOADS })
        const before = client.getSessionId()
        const respond = startRequest()
        client.resetSessionId()
        expect(client.getSessionId()).not.toBe(before)
        await respond()
        expect(appRecords().map(({ sessionId }) => sessionId)).toEqual([before])
      })
    })
  })

  describe('payload turned off and on again during a request', () => {
    const requestDuring = async (toggle: () => void | Promise<void>): Promise<any> => {
      pluginMock.captureNetworkEvent.mockClear()
      const pending = fetch(APP_URL, { method: 'POST', headers: { ...JSON_HEADERS, 'x-mark': '1' }, body: '{"a":"b"}' })
      await toggle()
      await (await pending).text()
      await flushMacrotasks()
      expect(recorded().filter((item) => item.name === APP_URL)).toHaveLength(1)
      return recorded().find((item) => item.name === APP_URL)
    }

    it.each([
      ['headers', { remoteRecordHeaders: false }, false, true],
      ['bodies', { remoteRecordBody: false }, true, false],
      ['timing', { remoteNetworkTimingEnabled: false }, false, false],
    ])('omits only what was off, without native generations (%s)', async (_name, off, keepsHeaders, keepsBodies) => {
      Platform.OS = 'android'
      await createClient()
      pushNativeState(ANDROID_STATE)

      const during = await requestDuring(() => {
        pushNativeState({ ...ANDROID_STATE, ...off })
        pushNativeState(ANDROID_STATE)
      })
      expect(during.requestHeaders !== undefined).toBe(keepsHeaders)
      expect(during.responseHeaders !== undefined).toBe(keepsHeaders)
      expect(during.requestBody !== undefined).toBe(keepsBodies)
      expect(during.responseBody !== undefined).toBe(keepsBodies)

      const after = await requestDuring(() => pushNativeState(ANDROID_STATE))
      expect(after.requestHeaders).toMatchObject({ 'x-mark': '1' })
      expect(after.requestBody).toBe('{"a":"b"}')
      expect(after.responseBody).toBe('{"ok":true}')
    })

    it('omits payloads turned off by the /config response that arrives during the request', async () => {
      Platform.OS = 'android'
      let respondToConfig!: () => void
      configRequest = new Promise((resolve) => {
        respondToConfig = resolve
      })
      await createClient()
      pushNativeState(ANDROID_STATE)

      const item = await requestDuring(async () => {
        remoteConfig = PAYLOADS_OFF
        respondToConfig()
        await flushMacrotasks()
        pushNativeState(ANDROID_STATE)
      })
      expect(item.requestHeaders).toBeUndefined()
      expect(item.requestBody).toBeUndefined()
      expect(item.responseBody).toBeUndefined()
    })

    it('stops copying response bytes, so they do not use up the queue', async () => {
      await createClient()
      pushNativeState(ANDROID_STATE)
      const megabyte = 'a'.repeat(1_000_000)
      appResponse = () => new Response(chunkedStream([megabyte]), { status: 200, headers: JSON_HEADERS })
      const responses = await Promise.all(Array.from({ length: 17 }, () => fetch(APP_URL)))
      pushNativeState({ ...ANDROID_STATE, remoteRecordBody: false })
      pushNativeState(ANDROID_STATE)

      const readers = responses.map((response) => response.body!.getReader())
      await Promise.all(readers.map((reader) => reader.read()))
      vi.useFakeTimers()
      await Promise.all(readers.map((reader) => reader.read()))
      vi.runAllTimers()
      expect(recorded()).toHaveLength(17)
    })

    it('omits a response body that was partly copied before the payload was turned off', async () => {
      await createClient()
      pushNativeState(ANDROID_STATE)
      appResponse = () => new Response(chunkedStream(['{"a":', '1}']), { status: 200, headers: JSON_HEADERS })

      const reader = (await fetch(APP_URL)).body!.getReader()
      await reader.read()
      pushNativeState({ ...ANDROID_STATE, remoteRecordBody: false })
      pushNativeState(ANDROID_STATE)
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('1}')
      expect((await reader.read()).done).toBe(true)
      await flushMacrotasks()

      expect(recorded()).toHaveLength(1)
      expect(recorded()[0].responseBody).toBeUndefined()
      expect(recorded()[0].responseHeaders).toBeDefined()
    })
  })

  const chunkedStream = (chunks: string[], options: { type?: 'bytes'; error?: Error } = {}): ReadableStream<any> => {
    const pending = [...chunks]
    return new originalReadableStream({
      type: options.type,
      pull(controller: any) {
        const next = pending.shift()
        if (next !== undefined) {
          controller.enqueue(new TextEncoder().encode(next))
        } else if (options.error) {
          controller.error(options.error)
          controller.byobRequest?.respond(0)
        } else {
          controller.close()
          controller.byobRequest?.respond(0)
        }
      },
    } as any)
  }

  // A response with no body property, like React Native's own fetch returns.
  const bodylessApiResponse = (text: string, error?: Error): Response => {
    let used = false
    const consume = async (): Promise<string> => {
      if (used) {
        throw new TypeError('Already read')
      }
      used = true
      if (error) {
        throw error
      }
      return text
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(JSON_HEADERS),
      text: consume,
      // As the json() of expo/fetch does.
      async json() {
        return JSON.parse(await this.text())
      },
      clone: () => bodylessApiResponse(text, error),
    } as unknown as Response
  }

  const readByob = async (body: ReadableStream<any>, size = 3): Promise<string> => {
    const reader = (body as any).getReader({ mode: 'byob' })
    let text = ''
    while (true) {
      const { done, value } = await reader.read(new Uint8Array(size))
      if (done) {
        return text
      }
      text += new TextDecoder().decode(value)
    }
  }

  const outcome = async (read: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await read()
    } catch (error) {
      return `threw ${(error as Error).name}`
    }
  }

  // Runs the same reads on an unwrapped and on a captured response: the app must not see a difference.
  const readCaptured = async (
    makeResponse: () => Response,
    use: (response: Response) => Promise<unknown>
  ): Promise<{ seen: unknown; records: any[] }> => {
    const expected = await use(makeResponse())
    appResponse = makeResponse
    const seen = await use(await fetch(APP_URL))
    expect(seen).toEqual(expected)
    await flushMacrotasks()
    return { seen, records: recorded() }
  }

  describe('byte stream responses', () => {
    it('keeps BYOB reads working to the end and records the whole body', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      const { seen, records } = await readCaptured(
        () => new Response(chunkedStream(['{"a":', '1}'], { type: 'bytes' }), { status: 200, headers: JSON_HEADERS }),
        (response) => readByob(response.body!)
      )
      expect(seen).toBe('{"a":1}')
      expect(records.map((item) => item.responseBody)).toEqual(['{"a":1}'])
    })

    it('keeps BYOB reads working on a clone and on the original', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      const { seen, records } = await readCaptured(
        () => new Response(chunkedStream(['{"a":', '1}'], { type: 'bytes' }), { status: 200, headers: JSON_HEADERS }),
        async (response) => {
          const clone = response.clone()
          return [await readByob(clone.body!, 2), await readByob(response.body!, 4)]
        }
      )
      expect(seen).toEqual(['{"a":1}', '{"a":1}'])
      expect(records.map((item) => item.responseBody)).toEqual(['{"a":1}'])
    })

    it('still rejects BYOB reads when the source is a default stream', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      const { seen } = await readCaptured(
        () => new Response(chunkedStream(['{"a":1}']), { status: 200, headers: JSON_HEADERS }),
        async (response) => [await outcome(() => readByob(response.body!)), await outcome(() => response.text())]
      )
      expect(seen).toEqual(['threw TypeError', '{"a":1}'])
    })

    it('falls back to a default stream when the runtime cannot construct byte streams', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      const response = new Response(chunkedStream(['{"a":1}'], { type: 'bytes' }), {
        status: 200,
        headers: JSON_HEADERS,
      })
      appResponse = () => response
      globalThis.ReadableStream = class extends originalReadableStream {
        constructor(source: any, strategy: any) {
          if (source?.type === 'bytes') {
            throw new RangeError('Invalid type is specified')
          }
          super(source, strategy)
        }
      } as unknown as typeof ReadableStream

      expect(await (await fetch(APP_URL)).text()).toBe('{"a":1}')
      await flushMacrotasks()
      expect(recorded().map((item) => item.responseBody)).toEqual(['{"a":1}'])
    })
  })

  describe('cloned responses', () => {
    const BODY = '{"a":1}'
    const readClone = async (response: Response): Promise<unknown> => [await response.clone().text()]
    const readOriginal = async (response: Response): Promise<unknown> => {
      response.clone()
      return [await response.text()]
    }
    const readBoth = async (response: Response): Promise<unknown> => {
      const clone = response.clone()
      return Promise.all([clone.text(), response.text()])
    }
    const readCloneOfClone = async (response: Response): Promise<unknown> => [await response.clone().clone().text()]
    const readAllThree = async (response: Response): Promise<unknown> => {
      const clone = response.clone()
      const second = clone.clone()
      return [await second.text(), await response.text(), await clone.text()]
    }
    const cloneAfterRead = async (response: Response): Promise<unknown> => [
      await response.text(),
      await outcome(async () => response.clone()),
    ]

    const streaming: Array<[string, (response: Response) => Promise<unknown>]> = [
      ['the clone only', readClone],
      ['the original only', readOriginal],
      ['both', readBoth],
      ['a clone of a clone only', readCloneOfClone],
      ['three branches', readAllThree],
      ['the original, then a clone attempt', cloneAfterRead],
      [
        'both, cloned after the body getter was used',
        async (response) => {
          void response.body
          const clone = response.clone()
          return [await clone.text(), await response.text()]
        },
      ],
      [
        'the original while a clone is cancelled',
        async (response) => {
          void response.clone().body!.cancel()
          return [await response.text()]
        },
      ],
      [
        'the clone after the original was partly read and cancelled',
        async (response) => {
          const clone = response.clone()
          const reader = response.body!.getReader()
          const first = new TextDecoder().decode((await reader.read()).value)
          void reader.cancel()
          return [first, await clone.text()]
        },
      ],
      [
        'the clone while a pending read of the original is cancelled',
        async (response) => {
          const clone = response.clone()
          const reader = response.body!.getReader()
          const pending = reader.read()
          void reader.cancel()
          await pending
          return [await clone.text()]
        },
      ],
      [
        'the clone ahead of the original',
        async (response) => {
          const clone = response.clone().body!.getReader()
          const original = response.body!.getReader()
          await clone.read()
          await clone.read()
          await original.read()
          return [(await clone.read()).done]
        },
      ],
      [
        'the original after a failed clone attempt under a lock',
        async (response) => {
          const reader = response.body!.getReader()
          const attempt = await outcome(async () => response.clone())
          let text = ''
          for (let next = await reader.read(); !next.done; next = await reader.read()) {
            text += new TextDecoder().decode(next.value)
          }
          return [attempt, text]
        },
      ],
    ]

    describe.each([
      ['default stream', undefined],
      ['byte stream', 'bytes' as const],
    ])('%s', (_name, type) => {
      it.each(streaming)('records one request with its body when the app reads %s', async (_case, use) => {
        await createClient()
        pushNativeState(IOS_STATE)
        const { records } = await readCaptured(
          () => new Response(chunkedStream(['{"a":', '1}'], { type }), { status: 200, headers: JSON_HEADERS }),
          use
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it('records one request without a body when every branch is cancelled', async () => {
        await createClient()
        pushNativeState(IOS_STATE)
        const { records } = await readCaptured(
          () => new Response(chunkedStream(['{"a":', '1}'], { type }), { status: 200, headers: JSON_HEADERS }),
          async (response) => {
            const clone = response.clone()
            await Promise.all([clone.body!.cancel(), response.body!.cancel()])
            return 'cancelled'
          }
        )
        expect(records).toHaveLength(1)
        expect(records[0].responseBody).toBeUndefined()
      })

      it('records one request without a body when the stream fails for both branches', async () => {
        await createClient()
        pushNativeState(IOS_STATE)
        const { seen, records } = await readCaptured(
          () =>
            new Response(chunkedStream(['{"a":'], { type, error: new RangeError('connection lost') }), {
              status: 200,
              headers: JSON_HEADERS,
            }),
          async (response) => {
            const clone = response.clone()
            return Promise.all([outcome(() => clone.text()), outcome(() => response.text())])
          }
        )
        expect(seen).toEqual(['threw RangeError', 'threw RangeError'])
        expect(records).toHaveLength(1)
        expect(records[0].responseBody).toBeUndefined()
      })
    })

    it('keeps the other branch when a read that waits for the network is cancelled', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      let deliver!: () => void
      const network = new Promise<void>((resolve) => {
        deliver = resolve
      })
      const stream = new ReadableStream({
        async pull(controller) {
          await network
          controller.enqueue(new TextEncoder().encode(BODY))
          controller.close()
        },
      })
      appResponse = () => new Response(stream, { status: 200, headers: JSON_HEADERS })

      const response = await fetch(APP_URL)
      const clone = response.clone()
      const reader = response.body!.getReader()
      const pending = reader.read()
      await flushMacrotasks()
      void reader.cancel()
      expect((await pending).done).toBe(true)
      await flushMacrotasks()
      expect(recorded()).toHaveLength(0)

      deliver()
      expect(await clone.text()).toBe(BODY)
      await flushMacrotasks()
      expect(recorded().map((item) => item.responseBody)).toEqual([BODY])
    })

    it('does not read further ahead than the platform clone does', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      let pulls = 0
      const endless = (): Response =>
        new Response(
          new ReadableStream(
            {
              pull(controller) {
                pulls++
                controller.enqueue(new TextEncoder().encode('x'))
              },
            },
            { highWaterMark: 0 }
          ),
          { status: 200, headers: JSON_HEADERS }
        )
      const pullsAfter = async (response: Response): Promise<number> => {
        pulls = 0
        const clone = response.clone()
        void clone.body
        void response.body
        await flushMacrotasks()
        return pulls
      }
      const platformPulls = await pullsAfter(endless())
      appResponse = endless
      expect(await pullsAfter(await fetch(APP_URL))).toBe(platformPulls)
      expect(recorded()).toHaveLength(0)
    })

    it.each([
      ['the clone only', readClone],
      ['the original only', readOriginal],
      ['both', readBoth],
      ['a clone of a clone only', readCloneOfClone],
      ['three branches', readAllThree],
      ['the clone as JSON', async (response: Response) => [await response.clone().json()]],
    ])('records one request for a response without a body stream when the app reads %s', async (_case, use) => {
      await createClient()
      pushNativeState(IOS_STATE)
      const { records } = await readCaptured(() => bodylessApiResponse(BODY), use)
      expect(records.map((item) => item.responseBody)).toEqual([BODY])
    })

    it.each([
      ['clone', (response: Response) => [response.clone(), response]],
      ['original', (response: Response) => [response, response.clone()]],
    ])('keeps the body when json() fails on the %s and the app reads the other as text', async (_case, split) => {
      await createClient()
      pushNativeState(IOS_STATE)
      const { seen, records } = await readCaptured(
        () => bodylessApiResponse('plain words'),
        async (response) => {
          const [first, second] = split(response)
          return [
            await outcome(() => first.json()),
            await outcome(() => first.text()),
            await outcome(() => second.text()),
          ]
        }
      )
      expect(seen).toEqual(['threw SyntaxError', 'threw TypeError', 'plain words'])
      expect(records.map((item) => item.responseBody)).toEqual(['plain words'])
    })

    it('records one request without a body when a response without a body stream fails', async () => {
      await createClient()
      pushNativeState(IOS_STATE)
      const { records } = await readCaptured(
        () => bodylessApiResponse(BODY, new RangeError('connection lost')),
        async (response) => {
          const clone = response.clone()
          return [await outcome(() => clone.text()), await outcome(() => response.text())]
        }
      )
      expect(records).toHaveLength(1)
      expect(records[0].responseBody).toBeUndefined()
    })
  })

  describe('processing queue', () => {
    // Each processed record moves the clock by costMs, so the slices do not depend on machine speed.
    const createClientWithRecordCost = async (costMs: number): Promise<PostHog> => {
      const client = await createClient({
        sessionReplayConfig: {
          maskCapturedNetworkRequest: (request) => {
            vi.setSystemTime(Date.now() + costMs)
            return request
          },
        },
      })
      pushNativeState(IOS_STATE)
      await flushMacrotasks()
      pluginMock.captureNetworkEvent.mockClear()
      vi.useFakeTimers()
      return client
    }

    it('yields to other tasks once the time budget is spent', async () => {
      await createClientWithRecordCost(4)
      const counts: number[] = []
      for (let i = 0; i < 5; i++) {
        sendXhr(`item-${i}`)
      }
      while (vi.getTimerCount() > 0 && counts.length < 10) {
        vi.advanceTimersToNextTimer()
        counts.push(recorded().length)
      }
      expect(counts).toEqual([2, 4, 5])
      expect(recorded().map((item) => item.name)).toEqual(
        [0, 1, 2, 3, 4].map((i) => `https://api.example.com/item-${i}`)
      )
    })

    it('keeps one timer and still finishes when the clock moves back', async () => {
      await createClientWithRecordCost(-1000)
      sendXhr('item-0')
      sendXhr('item-1')
      vi.advanceTimersToNextTimer()
      expect(recorded()).toHaveLength(1)
      sendXhr('item-2')
      expect(vi.getTimerCount()).toBe(1)
      vi.runAllTimers()
      expect(recorded()).toHaveLength(3)
    })

    it('counts the records and bytes that wait for the next slice against the caps', async () => {
      await createClientWithRecordCost(4)
      CompletingXMLHttpRequest.responseText = 'a'.repeat(1_000_000)
      for (let i = 0; i < 17; i++) {
        sendXhr(`first-${i}`)
      }
      vi.advanceTimersToNextTimer()
      expect(recorded()).toHaveLength(2)
      // Lets the mocked native answer for the bodies it was given.
      for (let i = 0; i < 10; i++) {
        await Promise.resolve()
      }
      for (let i = 0; i < 3; i++) {
        sendXhr(`second-${i}`)
      }
      vi.runAllTimers()
      const names = recorded().map((item) => item.name.split('/').pop())
      expect(names).toHaveLength(18)
      expect(names.slice(-3)).toEqual(['first-15', 'second-0', 'second-1'])
    })

    describe('while native has not answered', () => {
      let answers: Array<{ resolve: (captured: boolean) => void; reject: (error: Error) => void }>

      beforeEach(() => {
        answers = []
        pluginMock.captureNetworkEvent.mockImplementation(
          () => new Promise((resolve, reject) => answers.push({ resolve, reject }))
        )
      })

      afterEach(async () => {
        pluginMock.captureNetworkEvent.mockImplementation(async () => true)
        answers.forEach(({ resolve }) => resolve(true))
        await Promise.resolve()
      })

      const sendAndDrain = (name: string, body: string): void => {
        CompletingXMLHttpRequest.responseText = body
        sendXhr(name)
        vi.advanceTimersByTime(0)
      }
      const BIG_BODY = 'a'.repeat(900_000)
      const fillBudget = (): void => {
        for (let i = 0; i < 20; i++) {
          sendAndDrain(`big-${i}`, BIG_BODY)
        }
        expect(recorded()).toHaveLength(17)
      }
      const isRecorded = (name: string): boolean => {
        sendAndDrain(name, BIG_BODY)
        return recorded().some((item) => item.name.endsWith(`/${name}`))
      }

      it.each<[string, (answer: (typeof answers)[number]) => void]>([
        ['answers', ({ resolve }) => resolve(true)],
        ['fails', ({ reject }) => reject(new Error('bridge'))],
      ])('keeps handed-over bodies in the budget until native %s', async (_name, settle) => {
        await createClientWithRecordCost(0)
        fillBudget()
        expect(isRecorded('before')).toBe(false)
        settle(answers[0])
        await vi.advanceTimersByTimeAsync(0)
        expect(isRecorded('after')).toBe(true)
        expect(isRecorded('one-too-many')).toBe(false)
      })

      it('gives the budget back when the native call times out', async () => {
        await createClientWithRecordCost(0)
        fillBudget()
        vi.advanceTimersByTime(9_999)
        expect(isRecorded('before')).toBe(false)
        vi.advanceTimersByTime(1)
        expect(isRecorded('after')).toBe(true)
      })

      it('counts the body that the callback returned, and still has room for a request without one', async () => {
        await createClient({
          sessionReplayConfig: {
            maskCapturedNetworkRequest: (request) =>
              request.url.includes('grown') ? { ...request, responseBody: 'é'.repeat(4_500_000) } : request,
          },
        })
        pushNativeState(IOS_STATE)
        await flushMacrotasks()
        pluginMock.captureNetworkEvent.mockClear()
        vi.useFakeTimers()

        sendAndDrain('grown-0', '{}')
        sendAndDrain('grown-1', '{}')
        sendAndDrain('no-room', '{}')
        sendAndDrain('timing', '')
        expect(recorded().map((item) => item.name.split('/').pop())).toEqual(['grown-0', 'grown-1', 'timing'])
      })

      it.each([
        ['with a body', '{}'],
        ['without a body', ''],
      ])('contains a failing native call for a request %s', async (_name, body) => {
        await createClientWithRecordCost(0)
        sendAndDrain('failing', body)
        const onUnhandled = vi.fn()
        process.on('unhandledRejection', onUnhandled)
        try {
          answers[0].reject(new Error('bridge'))
          vi.useRealTimers()
          await flushMacrotasks()
          expect(onUnhandled).not.toHaveBeenCalled()
        } finally {
          process.off('unhandledRejection', onUnhandled)
        }
      })

      it('still records requests without a body', async () => {
        await createClientWithRecordCost(0)
        fillBudget()
        for (let i = 0; i < 40; i++) {
          sendAndDrain(`timing-${i}`, '')
        }
        expect(recorded()).toHaveLength(57)
      })

      it.each<[string, (client: PostHog) => Promise<unknown>]>([
        [
          'native stops and starts',
          async () => {
            pushNativeState({ ...IOS_STATE, replayActive: false })
            pushNativeState({ ...IOS_STATE, replayActivationGeneration: 2 })
          },
        ],
        [
          'the client is replaced',
          async (client) => {
            vi.useRealTimers()
            await client.shutdown()
            await createClient()
            pushNativeState(IOS_STATE)
          },
        ],
      ])('keeps counting them when %s', async (_name, restart) => {
        const client = await createClientWithRecordCost(0)
        fillBudget()
        await restart(client)
        CompletingXMLHttpRequest.responseText = BIG_BODY
        sendXhr('after')
        CompletingXMLHttpRequest.responseText = ''
        sendXhr('timing')
        await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : flushMacrotasks())
        expect(
          recorded()
            .slice(17)
            .map((item) => item.name)
        ).toEqual(['https://api.example.com/timing'])
      })
    })

    const stops: Array<[string, (client: PostHog) => unknown]> = [
      ['stopSessionRecording()', (client) => client.stopSessionRecording()],
      ['reset()', (client) => client.reset()],
      ['optOut()', (client) => client.optOut()],
      ['shutdown()', (client) => client.shutdown()],
      ['a native stop', () => pushNativeState({ ...IOS_STATE, replayActive: false })],
    ]

    it.each(stops)('drops the records that wait for the next slice on %s', async (_name, stop) => {
      const client = await createClientWithRecordCost(4)
      for (let i = 0; i < 5; i++) {
        sendXhr(`item-${i}`)
      }
      vi.advanceTimersToNextTimer()
      expect(recorded()).toHaveLength(2)
      const stopped = stop(client)
      await vi.advanceTimersByTimeAsync(100)
      expect(recorded()).toHaveLength(2)
      vi.useRealTimers()
      void stopped
    })

    it('processes new records after a stop between slices', async () => {
      await createClientWithRecordCost(4)
      for (let i = 0; i < 5; i++) {
        sendXhr(`item-${i}`)
      }
      vi.advanceTimersToNextTimer()
      pushNativeState({ ...IOS_STATE, replayActive: false })
      pushNativeState({ ...IOS_STATE, replayActivationGeneration: 2 })
      sendXhr('after-restart')
      vi.runAllTimers()
      expect(recorded().map((item) => item.name.split('/').pop())).toEqual(['item-0', 'item-1', 'after-restart'])
    })

    describe('a large body', () => {
      const largeBody = (length: number): string => '{"some":"text"},'.repeat(length / 16)
      const LARGE_BODY = largeBody(64_000)

      // Every look at the clock moves it, so a slice ends after its second step whatever the machine speed.
      const useSteppingClock = (): void => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        let now = Date.now()
        vi.spyOn(Date, 'now').mockImplementation(() => (now += 5))
      }

      const createClientWithSteppingClock = async (config?: PostHogSessionReplayConfig): Promise<PostHog> => {
        const client = await createClient({ sessionReplayConfig: config })
        pushNativeState(IOS_STATE)
        await flushMacrotasks()
        pluginMock.captureNetworkEvent.mockClear()
        useSteppingClock()
        return client
      }

      const sendBody = (name: string, body: string): void => {
        CompletingXMLHttpRequest.responseText = body
        sendXhr(name)
      }
      const recordedNames = (): string[] => recorded().map((item) => item.name.split('/').pop())

      const reads: Array<[string, () => Promise<void> | void]> = [
        ['text', () => sendBody('large', LARGE_BODY)],
        [
          'bytes',
          async () => {
            appResponse = () => new Response(LARGE_BODY, { status: 200, headers: JSON_HEADERS })
            await (await fetch('https://api.example.com/large')).arrayBuffer()
          },
        ],
      ]

      it.each(reads)('of %s lets other tasks run before it is recorded', async (_name, read) => {
        await createClientWithSteppingClock()
        await read()
        const other = vi.fn(() => expect(recorded()).toHaveLength(0))
        vi.advanceTimersToNextTimer()
        setTimeout(other, 0)
        expect(vi.getTimerCount()).toBe(2)
        vi.runAllTimers()
        expect(other).toHaveBeenCalledTimes(1)
        expect(recorded().map((item) => item.responseBody)).toEqual([LARGE_BODY])
      })

      it.each(reads)('of %s is given to the mask callback once, after its last part', async (_name, read) => {
        const mask = vi.fn((request) => request)
        await createClientWithSteppingClock({ maskCapturedNetworkRequest: mask })
        await read()
        vi.advanceTimersToNextTimer()
        expect(mask).not.toHaveBeenCalled()
        vi.runAllTimers()
        expect(mask).toHaveBeenCalledTimes(1)
        expect(mask.mock.calls[0][0].responseBody).toBe(LARGE_BODY)
      })

      it.each([
        [
          'redacted for a keyword',
          '"password"',
          '[SessionRecording] Response body redacted as might contain: password',
        ],
        ['left out for a control character', '\u0000', undefined],
      ])('is %s in its last part', async (_name, end, expected) => {
        await createClientWithSteppingClock()
        sendBody('large', LARGE_BODY + end)
        vi.runAllTimers()
        expect(recorded().map((item) => item.responseBody)).toEqual([expected])
      })

      it('of the request is paused before the response', async () => {
        await createClientWithSteppingClock()
        appResponse = () => new Response(LARGE_BODY, { status: 200, headers: JSON_HEADERS })
        await (await fetch(APP_URL, { method: 'POST', headers: JSON_HEADERS, body: LARGE_BODY })).text()
        vi.runAllTimers()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0]).toMatchObject({ requestBody: LARGE_BODY, responseBody: LARGE_BODY })
      })

      it('holds back the next record, which keeps its place', async () => {
        await createClientWithSteppingClock()
        sendBody('large', LARGE_BODY)
        sendBody('small', '{}')
        vi.advanceTimersToNextTimer()
        sendBody('later', '{}')
        expect(vi.getTimerCount()).toBe(1)
        expect(recorded()).toHaveLength(0)
        vi.runAllTimers()
        expect(recordedNames()).toEqual(['large', 'small', 'later'])
      })

      it.each(stops)('is dropped while it is paused on %s', async (_name, stop) => {
        const client = await createClientWithSteppingClock()
        sendBody('large', LARGE_BODY)
        vi.advanceTimersToNextTimer()
        expect(vi.getTimerCount()).toBe(1)
        const stopped = stop(client)
        await vi.advanceTimersByTimeAsync(100)
        expect(recorded()).toHaveLength(0)
        vi.useRealTimers()
        void stopped
      })

      it('is recorded without the body when body capture is turned off while it is paused', async () => {
        await createClientWithSteppingClock()
        sendBody('large', LARGE_BODY)
        vi.advanceTimersToNextTimer()
        pushNativeState({ ...IOS_STATE, remoteRecordBody: false })
        vi.advanceTimersToNextTimer()
        expect(recordedNames()).toEqual(['large'])
        expect(recorded()[0]).not.toHaveProperty('responseBody')
      })

      // 17 bodies of 900,000 bytes fit in the budget.
      it.each([
        ['counts against the budget while it is paused', () => {}, 16, true],
        [
          'gives its budget back when it is dropped',
          () => {
            pushNativeState({ ...IOS_STATE, replayActive: false })
            pushNativeState({ ...IOS_STATE, replayActivationGeneration: 2 })
          },
          17,
          false,
        ],
      ])('%s', async (_name, whilePaused, expected, isRecorded) => {
        await createClientWithSteppingClock()
        sendBody('large', largeBody(900_000))
        vi.advanceTimersToNextTimer()
        whilePaused()
        for (let i = 0; i < 20; i++) {
          sendBody(`next-${i}`, 'a'.repeat(900_000))
        }
        await vi.runAllTimersAsync()
        expect(recordedNames().filter((name) => name.startsWith('next'))).toHaveLength(expected)
        expect(recordedNames().includes('large')).toBe(isRecorded)
      })

      it('counts as one of the 32 records while it is paused', async () => {
        await createClientWithSteppingClock()
        sendBody('large', LARGE_BODY)
        vi.advanceTimersToNextTimer()
        for (let i = 0; i < 40; i++) {
          sendBody(`next-${i}`, '{}')
        }
        await vi.runAllTimersAsync()
        expect(recorded()).toHaveLength(32)
      })

      it('is dropped alone when resuming it throws', () => {
        let failures = 0
        const emitNetworkEvent = vi.fn(async () => {})
        const capture = new PostHogReplayNetworkCapture({
          getHost: () => HOST,
          getSnapshotEndpoint: () => '/s/',
          getSessionId: () => 'session',
          isOptedOut: () => {
            if (failures > 0) {
              failures -= 1
              throw new Error('storage')
            }
            return false
          },
          isDisabled: () => false,
          isShutDown: () => false,
          getConfig: () => ({ captureNetworkBodies: true }),
          emitNetworkEvent,
          nativeCallTimeoutMs: 10_000,
          logWarning: () => {},
        })
        capture.applyRemoteConfig(PAYLOADS_ON)
        capture.applyNativeState(IOS_STATE)
        capture.install()
        try {
          useSteppingClock()
          sendBody('large', LARGE_BODY)
          sendBody('small', '{}')
          vi.advanceTimersToNextTimer()
          failures = 1
          vi.runAllTimers()
          expect(emitNetworkEvent.mock.calls.map(([item]: any[]) => item.name)).toEqual([
            'https://api.example.com/small',
          ])
        } finally {
          capture.uninstall()
        }
      })
    })
  })
})
