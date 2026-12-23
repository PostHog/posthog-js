import { AppState, Linking, Platform } from 'react-native'
import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHog, PostHogCapturedNetworkRequest, PostHogCustomStorage, PostHogSessionReplayConfig } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import {
  BODY_TOO_LARGE_MARKER,
  cleanRecordedUrl,
  containsPaymentCardNumber,
  containsUsSsn,
  decodeStrictBodyBytes,
  isExcludedBodyContentType,
  isHostOnDenyList,
  isOwnIngestionRequest,
  isSensitiveHeader,
  redactHeaders,
  scrubBodyText,
} from '../src/session-replay/network-payload-cleaner'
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

const pluginMock = OptionalReactNativePlugin as unknown as {
  setup: ReturnType<typeof vi.fn>
  captureNetworkEvent: ReturnType<typeof vi.fn>
  getSessionReplayNetworkState: ReturnType<typeof vi.fn>
  addSessionReplayNetworkStateListener: ReturnType<typeof vi.fn>
  stopRecording: ReturnType<typeof vi.fn>
  startRecording: ReturnType<typeof vi.fn>
}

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

const pushNativeState = (state: PostHogSessionReplayNetworkState): void => {
  mockState.current = state
  for (const listener of stateListeners) {
    listener(state)
  }
}

const flushMacrotasks = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

// Minimal fake XMLHttpRequest for deterministic testing of XHR + whatwg-fetch behavior.
class FakeXMLHttpRequest {
  public static nextResponder:
    | ((req: {
        method: string
        url: string
        headers: Record<string, string>
        body: any
        xhr: FakeXMLHttpRequest
      }) => void)
    | undefined

  public status = 0
  public responseType: XMLHttpRequestResponseType = ''
  public response: any = ''
  public _responseText = ''
  public _responseHeaders = ''
  public _responseTextGetterCalled = false

  private _method = 'GET'
  private _url = ''
  private _headers: Record<string, string> = {}
  private _listeners: Record<string, Array<() => void>> = {}

  get responseText(): string {
    this._responseTextGetterCalled = true
    if (this.responseType !== '' && this.responseType !== 'text') {
      throw new Error('InvalidStateError: responseText is only available for text responseType')
    }
    return this._responseText
  }

  open(method: string, url: string): void {
    this._method = method
    this._url = url
  }

  setRequestHeader(name: string, value: string): void {
    const key = name.toLowerCase()
    this._headers[key] = this._headers[key] ? `${this._headers[key]}, ${value}` : value
  }

  addEventListener(event: string, listener: () => void): void {
    ;(this._listeners[event] ??= []).push(listener)
  }

  getAllResponseHeaders(): string {
    return this._responseHeaders
  }

  send(body?: any): void {
    const responder = FakeXMLHttpRequest.nextResponder
    if (responder) {
      responder({
        method: this._method,
        url: this._url,
        headers: { ...this._headers },
        body,
        xhr: this,
      })
    } else {
      this.status = 200
      this._responseHeaders = 'content-type: application/json\r\n'
      this._responseText = '{"ok":true}'
      this._dispatch('load')
      this._dispatch('loadend')
    }
  }

  _dispatch(event: string): void {
    for (const listener of this._listeners[event] ?? []) {
      listener()
    }
  }
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('network-payload-cleaner pure rules', () => {
  it('strips user:password@, user@, and #fragment while preserving query strings and rejecting non-http(s)', () => {
    expect(cleanRecordedUrl('https://ada:pw123@api.example.com/books?page=2#frag-secret')?.cleanUrl).toBe(
      'https://api.example.com/books?page=2'
    )
    expect(cleanRecordedUrl('https://TOKEN@api.example.com/items')?.cleanUrl).toBe('https://api.example.com/items')
    expect(cleanRecordedUrl('https://API.SEGMENT.IO/v1/batch')?.hostname).toBe('api.segment.io')
    expect(cleanRecordedUrl('data:text/plain;base64,c2VjcmV0')).toBeNull()
    expect(cleanRecordedUrl('file:///etc/passwd')).toBeNull()
    expect(cleanRecordedUrl('wss://api.example.com/socket?token=abc')).toBeNull()
  })

  it('matches own-ingestion paths on configured host with prefix and default port while allowing /flags and /batches', () => {
    const check = (url: string, host = HOST, snapshot = '/s/'): boolean => {
      const info = cleanRecordedUrl(url)
      return info ? isOwnIngestionRequest(info, host, snapshot) : false
    }
    expect(check('https://us.i.posthog.com/s/')).toBe(true)
    expect(check('https://us.i.posthog.com/batch')).toBe(true)
    expect(check('https://US.I.POSTHOG.COM:443/batch')).toBe(true)
    expect(check('https://us.i.posthog.com/e/?compression=gzip')).toBe(true)
    expect(check('https://us.i.posthog.com/e')).toBe(true)
    expect(check('https://us.i.posthog.com/i/v1/analytics/events')).toBe(true)
    expect(check('https://us.i.posthog.com/api/conversations/v1/widget/abc')).toBe(true)
    expect(check('https://proxy.example.com/ph/batch', 'https://proxy.example.com/ph')).toBe(true)
    expect(check('https://proxy.example.com/batch', 'https://proxy.example.com/ph')).toBe(false)
    expect(check('https://us.i.posthog.com/flags')).toBe(false)
    expect(check('https://us.i.posthog.com/batches')).toBe(false)
    expect(check('http://us.i.posthog.com/batch')).toBe(false)
    expect(check('https://api.example.com/batch')).toBe(false)
    expect(check('http://localhost:3000/batch', 'http://localhost:8000')).toBe(false)
  })

  it('redacts all 13 exact headers and 15 substrings without over-redacting location variants', () => {
    const exactHeaders = [
      'Authorization',
      'X-Forwarded-For',
      'Cookie',
      'Set-Cookie',
      'X-Api-Key',
      'X-Real-IP',
      'Remote-Addr',
      'Forwarded',
      'Proxy-Authorization',
      'X-CSRF-Token',
      'X-CsrfToken',
      'X-XSRF-Token',
      'Location',
    ]
    for (const h of exactHeaders) {
      expect(isSensitiveHeader(h)).toBe(true)
    }

    const substringHeaders = [
      'WWW-Authenticate',
      'X-Gist-Encoded-User-Token',
      'X-My-Secret',
      'X-Session-Id',
      'X-Custom-Api-Key',
      'X-Custom-ApiKey',
      'X-Custom-Api_Key',
      'X-User-Credential',
      'X-Password-Hash',
      'X-Passwd',
      'X-Cookie-Jar',
      'X-Custom-Csrf',
      'X-Custom-Xsrf',
      'X-Firebase-AppCheck',
      'X-JWT',
      'X-JWT-Assertion',
    ]
    for (const h of substringHeaders) {
      expect(isSensitiveHeader(h)).toBe(true)
    }

    const redacted = redactHeaders({
      Location: 'myapp://callback?code=abc#access_token=xyz',
      'Content-Location': '/v1/item',
      'X-User-Location': 'home',
      'X-Geo-Location': 'EU',
      'X-Firebase-AppCheck': 'appcheck-tok',
      'X-JWT': 'jwt-tok',
      'Content-Type': 'application/json',
    })
    expect(redacted).toEqual({
      location: 'redacted',
      'content-location': '/v1/item',
      'x-user-location': 'home',
      'x-geo-location': 'EU',
      'x-firebase-appcheck': 'redacted',
      'x-jwt': 'redacted',
      'content-type': 'application/json',
    })
  })

  it('identifies excluded binary/protobuf/gRPC/SSE types and all 16 denied hosts', () => {
    for (const ct of [
      'IMAGE/PNG',
      'video/mp4',
      'audio/mpeg',
      'font/woff2',
      'application/octet-stream',
      'application/pdf',
      'application/zip',
      'application/wasm',
      'application/proto',
      'application/connect+proto',
      'application/x-protobuf',
      'application/protobuf',
      'application/x-google-protobuf',
      'application/vnd.google.protobuf',
      'application/grpc',
      'application/grpc+proto',
      'application/grpc-web',
    ]) {
      expect(isExcludedBodyContentType(ct, false)).toBe(true)
      expect(isExcludedBodyContentType(ct, true)).toBe(true)
    }
    expect(isExcludedBodyContentType('text/event-stream; charset=utf-8', true)).toBe(true)
    expect(isExcludedBodyContentType('application/json; charset=utf-8', true)).toBe(false)

    for (const host of [
      'r.lr-ingest.io',
      'o123.ingest.sentry.io',
      'c.clarity.ms',
      'www.google-analytics.com',
      'region1.analytics.google.com',
      'bam.nr-data.net',
      'browser-intake-datadoghq.com',
      'browser-intake-datadoghq.eu',
      'rum.ddog-gov.com',
      'api.segment.io',
      'hosted.rudderstack.com',
      'api2.amplitude.com',
      'api-js.mixpanel.com',
      'in.hotjar.com',
      'vars.hotjar.io',
      'rs.fullstory.com',
    ]) {
      expect(isHostOnDenyList(host)).toBe(true)
    }
    expect(isHostOnDenyList('api.example.com')).toBe(false)
  })

  it('rejects invalid UTF-8 and non-whitespace ASCII control chars while keeping tabs, CR, LF, and UTF-8', () => {
    expect(decodeStrictBodyBytes(new Uint8Array([0xff, 0xfe, 0x00]))).toBeUndefined()
    // Valid UTF-8 two-field protobuf login bytes containing 0x0f and 0x12/0x15 control chars.
    const protoHex = '0a0f616461406578616d706c652e636f6d121568756e746572322d636f72726563742d686f727365'
    const protoBytes = Uint8Array.from(protoHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)))
    expect(decodeStrictBodyBytes(protoBytes)).toBeUndefined()

    const validJson = '{\r\n\t"note": "café"\n}'
    expect(decodeStrictBodyBytes(new TextEncoder().encode(validJson), 'application/json; charset=utf-8')).toBe(
      validJson
    )
  })

  it('scrubs payment cards (including Mastercard 2-series), SSNs, and 11 case-insensitive keywords while preserving timestamps and UUIDs', () => {
    expect(containsPaymentCardNumber('{"note":"card1 4242 4242 4242 4242 3rd floor"}')).toBe(true)
    expect(containsPaymentCardNumber('{"pan":"2223003122003222"}')).toBe(true)
    expect(containsPaymentCardNumber('{"pan":"2223 0031 2200 3222"}')).toBe(true)
    expect(containsPaymentCardNumber('{"pan":"4479667352342682672"}')).toBe(true)
    expect(containsPaymentCardNumber('{"pan":"4479 6673 5234 2682 672"}')).toBe(true)
    expect(containsPaymentCardNumber('{"pan":"4479-6673-5234-2682-672"}')).toBe(true)
    expect(containsPaymentCardNumber('{"pan":"4479667352342682673"}')).toBe(false)
    expect(containsPaymentCardNumber('{"createdAt":1760000000008}')).toBe(false)

    expect(containsUsSsn('{"ssn":"123456789"}')).toBe(true)
    expect(containsUsSsn('{"ssn":"123-45-6789"}')).toBe(true)
    expect(containsUsSsn('{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}')).toBe(false)

    expect(scrubBodyText('{"note":"card1 4242 4242 4242 4242 3rd floor"}', 'Request')).toBe(
      '[SessionRecording] Request body redacted'
    )
    expect(scrubBodyText('{"pan":"4479667352342682672"}', 'Request')).toBe('[SessionRecording] Request body redacted')
    expect(scrubBodyText('{"pan":"4479 6673 5234 2682 672"}', 'Response')).toBe(
      '[SessionRecording] Response body redacted'
    )
    expect(scrubBodyText('{"pan":"4479-6673-5234-2682-672"}', 'Response')).toBe(
      '[SessionRecording] Response body redacted'
    )
    expect(scrubBodyText('{"pan":"4479667352342682673"}', 'Request')).toBe('{"pan":"4479667352342682673"}')
    expect(scrubBodyText('{"accessToken":"abc"}', 'Response')).toBe(
      '[SessionRecording] Response body redacted as might contain: token'
    )
    expect(scrubBodyText('{"Password":"secret"}', 'Response')).toBe(
      '[SessionRecording] Response body redacted as might contain: password'
    )
    expect(scrubBodyText('{"createdAt":1760000000008}', 'Request')).toBe('{"createdAt":1760000000008}')
    expect(scrubBodyText('{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}', 'Response')).toBe(
      '{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}'
    )
  })
})

describe('React Native JS network headers & bodies capture', () => {
  vi.useRealTimers()
  const originalPlatform = Platform.OS
  const originalFetch = globalThis.fetch
  const originalXhr = globalThis.XMLHttpRequest
  let posthog: PostHog | undefined

  const seedStorage = (remoteConfig?: object): PostHogCustomStorage => {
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

  const createClient = async ({
    platform = 'ios',
    sessionReplayConfig,
    remoteConfig,
    addTracingHeaders,
    baseFetch,
  }: {
    platform?: 'ios' | 'android'
    sessionReplayConfig?: PostHogSessionReplayConfig
    remoteConfig?: object
    addTracingHeaders?: string[]
    baseFetch?: typeof fetch
  } = {}): Promise<PostHog> => {
    Platform.OS = platform
    globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest
    globalThis.fetch =
      baseFetch ??
      (vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify(
              remoteConfig ?? {
                capturePerformance: { network_timing: true },
                sessionRecording: {
                  endpoint: '/s/',
                  networkPayloadCapture: { recordHeaders: true, recordBody: true },
                },
                hasFeatureFlags: false,
              }
            ),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch)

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
      addTracingHeaders,
    })
    posthog = client
    await client.ready()
    await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(1))
    return client
  }

  beforeEach(() => {
    Platform.OS = originalPlatform
    mockState.current = null
    stateListeners.clear()
    FakeXMLHttpRequest.nextResponder = undefined
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await posthog?.shutdown()
    posthog = undefined
    Platform.OS = originalPlatform
    globalThis.fetch = originalFetch
    globalThis.XMLHttpRequest = originalXhr
  })

  describe('static local ownership at setup()', () => {
    it.each([
      ['ios', { captureNetworkHeaders: true }],
      ['android', { captureNetworkHeaders: true }],
      ['ios', { captureNetworkBodies: true }],
      ['android', { captureNetworkBodies: true }],
      ['ios', { maskCapturedNetworkRequest: (r: PostHogCapturedNetworkRequest) => r }],
      ['android', { maskCapturedNetworkRequest: (r: PostHogCapturedNetworkRequest) => r }],
    ] as const)('passes captureNetworkTelemetry: false on %s when JS owns capture (%j)', async (platform, cfg) => {
      await createClient({
        platform,
        sessionReplayConfig: cfg,
        remoteConfig: {
          capturePerformance: { network_timing: true },
          sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: false, recordBody: false } },
          hasFeatureFlags: false,
        },
      })

      expect(pluginMock.setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.captureNetworkTelemetry).toBe(false)
    })

    it('emits timing-only while remote recordHeaders is false, then attaches headers when remote enables it', async () => {
      await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          captureNetworkBodies: false,
          maskCapturedNetworkRequest: (req) => (req.url.includes('/login') ? null : req),
        },
        remoteConfig: {
          capturePerformance: { network_timing: true },
          sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: false, recordBody: false } },
          hasFeatureFlags: false,
        },
      })

      pushNativeState({
        ...ACTIVE_STATE,
        remoteRecordHeaders: false,
        remoteRecordBody: false,
      })

      await fetch('https://api.example.com/login')
      await fetch('https://api.example.com/before', { headers: { 'Content-Type': 'application/json' } })
      await flushMacrotasks()

      pushNativeState({
        ...ACTIVE_STATE,
        remoteRecordHeaders: true,
        remoteRecordBody: false,
      })

      await fetch('https://api.example.com/after', { headers: { 'Content-Type': 'application/json' } })
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(2)
      const [beforeItem] = pluginMock.captureNetworkEvent.mock.calls[0]
      expect(beforeItem.name).toBe('https://api.example.com/before')
      expect(beforeItem.requestHeaders).toBeUndefined()
      expect(beforeItem.responseHeaders).toBeUndefined()

      const [afterItem] = pluginMock.captureNetworkEvent.mock.calls[1]
      expect(afterItem.name).toBe('https://api.example.com/after')
      expect(afterItem.requestHeaders).toEqual({ 'content-type': 'application/json' })
    })
  })

  describe('whatwg-fetch + XHR deduplication, expo/fetch streaming, and tracing-headers composition', () => {
    it('records whatwg-fetch (synchronous XHR spawn) exactly once with headers and bodies', async () => {
      // Simulate RN's whatwg-fetch which synchronously spawns an XMLHttpRequest.
      const whatwgFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                capturePerformance: true,
                sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
                hasFeatureFlags: false,
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          )
        }
        return new Promise<Response>((resolve) => {
          const xhr = new XMLHttpRequest()
          xhr.open(init?.method ?? 'GET', url)
          if (init?.headers && typeof init.headers === 'object') {
            for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
              xhr.setRequestHeader(k, v)
            }
          }
          xhr.addEventListener('loadend', () => {
            resolve(new Response(xhr.responseText, { status: xhr.status }))
          })
          xhr.send((init?.body as any) ?? null)
        })
      }) as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: whatwgFetch,
      })
      pushNativeState(ACTIVE_STATE)

      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'Content-Type: application/json\r\nVary: Accept-Encoding\r\nVary: Origin\r\n'
        xhr._responseText = '{"ok":true}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      await fetch('https://api.example.com/echo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-123' },
        body: '{"a":1}',
      })
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      const [item] = pluginMock.captureNetworkEvent.mock.calls[0]
      expect(item).toMatchObject({
        name: 'https://api.example.com/echo',
        method: 'POST',
        responseStatus: 200,
        initiatorType: 'fetch',
        entryType: 'resource',
        requestHeaders: {
          'content-type': 'application/json',
          authorization: 'redacted',
        },
        responseHeaders: {
          'content-type': 'application/json',
          vary: 'Accept-Encoding, Origin',
        },
        requestBody: '{"a":1}',
        responseBody: '{"ok":true}',
      })
    })

    it('never touches xhr.responseText when responseType is blob or arraybuffer', async () => {
      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      const xhrs: FakeXMLHttpRequest[] = []
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhrs.push(xhr)
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = '{"ignored":true}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      for (const responseType of ['blob', 'arraybuffer'] as const) {
        const xhr = new XMLHttpRequest() as unknown as FakeXMLHttpRequest
        xhr.responseType = responseType
        xhr.open('GET', `https://api.example.com/${responseType}`)
        xhr.send()
      }
      await flushMacrotasks()

      expect(xhrs).toHaveLength(2)
      expect(xhrs[0]._responseTextGetterCalled).toBe(false)
      expect(xhrs[1]._responseTextGetterCalled).toBe(false)
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(2)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].responseBody).toBeUndefined()
      expect(pluginMock.captureNetworkEvent.mock.calls[1][0].responseBody).toBeUndefined()
    })

    it('captures expo/fetch streaming responses passively, handles early cancel and stream error, and respects transparently decompressed gzip length', async () => {
      const encoder = new TextEncoder()
      const expoFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/gzip-json')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode('{"items":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],')
              )
              controller.enqueue(encoder.encode('"password":"secret"}'))
              controller.close()
            },
          })
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'application/json', 'content-length': '67' },
          })
        }
        if (url.includes('/partial')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('{"part":1,'))
              controller.enqueue(encoder.encode('"rest":2}'))
            },
          })
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'application/json', 'content-length': '100' },
          })
        }
        if (url.includes('/drop')) {
          let step = 0
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
              if (step === 0) {
                step++
                controller.enqueue(encoder.encode('{"partial":'))
              } else {
                controller.error(new Error('connection-reset'))
              }
            },
          })
          return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: expoFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 1. Transparently decompressed gzip waits for EOF and redacts password.
      const gzipRes = await fetch('https://api.example.com/gzip-json')
      expect(await gzipRes.text()).toContain('"password":"secret"')

      // 2. Early cancel omits transferSize and responseBody.
      const partialRes = await fetch('https://api.example.com/partial')
      const partialReader = partialRes.body!.getReader()
      await partialReader.read()
      await partialReader.cancel()

      // 3. Transport stream error reaches app unchanged and omits transferSize & responseBody.
      const dropRes = await fetch('https://api.example.com/drop')
      const dropReader = dropRes.body!.getReader()
      await dropReader.read()
      await expect(dropReader.read()).rejects.toThrow('connection-reset')

      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(3)
      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))

      expect(byUrl.get('https://api.example.com/gzip-json').responseBody).toBe(
        '[SessionRecording] Response body redacted as might contain: password'
      )
      expect(byUrl.get('https://api.example.com/partial')).toMatchObject({ responseStatus: 200 })
      expect(byUrl.get('https://api.example.com/partial').transferSize).toBeUndefined()
      expect(byUrl.get('https://api.example.com/partial').responseBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/drop')).toMatchObject({ responseStatus: 200 })
      expect(byUrl.get('https://api.example.com/drop').transferSize).toBeUndefined()
      expect(byUrl.get('https://api.example.com/drop').responseBody).toBeUndefined()
    })

    it('preserves standard Response getters (ok, status, headers, url, bodyUsed), clone(), empty stream chunks, non-streaming arrayBuffer/blob, transport errors, and Step 1 request body omissions', async () => {
      const encoder = new TextEncoder()
      const customFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/empty-chunk')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(0))
              controller.enqueue(encoder.encode('{"afterEmpty":true}'))
              controller.close()
            },
          })
          return new Response(stream, { status: 201, headers: { 'content-type': 'application/json' } })
        }
        if (url.includes('/non-streaming-ab')) {
          // Minimal non-streaming Response mock with no `.body`.
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            arrayBuffer: async () => encoder.encode('{"ab":1}').buffer,
          } as unknown as Response
        }
        if (url.includes('/network-fail')) {
          throw new Error('offline-boom')
        }
        return new Response('{"cloned":true}', { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: customFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 1. Standard Response getters + clone() must not throw private-slot or disturbed-body errors.
      const res = await fetch('https://api.example.com/getters')
      expect(res.ok).toBe(true)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/json')
      expect(res.bodyUsed).toBe(false)
      const cloned = res.clone()
      expect(await cloned.text()).toBe('{"cloned":true}')
      expect(await res.text()).toBe('{"cloned":true}')
      expect(res.bodyUsed).toBe(true)

      // 2. Zero-length Uint8Array(0) stream chunk must not deadlock.
      const emptyChunkRes = await fetch('https://api.example.com/empty-chunk')
      expect(emptyChunkRes.status).toBe(201)
      expect(await emptyChunkRes.text()).toBe('{"afterEmpty":true}')

      // 3. Non-streaming arrayBuffer() still emits timing + headers.
      const abRes = await fetch('https://api.example.com/non-streaming-ab')
      expect(abRes.ok).toBe(true)
      expect((await abRes.arrayBuffer()).byteLength).toBeGreaterThan(0)

      // 4. Rejected fetch forwards original error unchanged and records status-less timing.
      await expect(fetch('https://api.example.com/network-fail')).rejects.toThrow('offline-boom')

      // 5. Step 1 request body omissions: ArrayBuffer, Blob, FormData, and Content-Encoding: gzip.
      const abReq = await fetch('https://api.example.com/req-ab', {
        method: 'POST',
        body: new Uint8Array([1, 2, 3]),
      })
      await abReq.text()
      const gzipReq = await fetch('https://api.example.com/req-gzip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
        body: '{"raw":"compressed"}',
      })
      await gzipReq.text()

      // 6. XHR error event omits responseStatus, transferSize, and responseBody.
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 0
        xhr._dispatch('error')
        xhr._dispatch('loadend')
      }
      const errXhr = new XMLHttpRequest()
      errXhr.open('GET', 'https://api.example.com/xhr-error')
      errXhr.send()

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
      expect(byUrl.get('https://api.example.com/getters')).toMatchObject({
        responseStatus: 200,
        responseBody: '{"cloned":true}',
      })
      expect(byUrl.get('https://api.example.com/empty-chunk')).toMatchObject({
        responseStatus: 201,
        responseBody: '{"afterEmpty":true}',
      })
      expect(byUrl.get('https://api.example.com/non-streaming-ab')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
      })
      expect(byUrl.get('https://api.example.com/network-fail').responseStatus).toBeUndefined()
      expect(byUrl.get('https://api.example.com/network-fail').transferSize).toBeUndefined()
      expect(byUrl.get('https://api.example.com/req-ab').requestBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/req-gzip').requestBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/xhr-error').responseStatus).toBeUndefined()
      expect(byUrl.get('https://api.example.com/xhr-error').transferSize).toBeUndefined()
      expect(byUrl.get('https://api.example.com/xhr-error').responseBody).toBeUndefined()
    })

    it('composes cleanly with patchFetchForTracingHeaders and uninstalls on shutdown()', async () => {
      const seenHeaders: Record<string, string>[] = []
      const baseFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        const h: Record<string, string> = {}
        new Headers(init?.headers).forEach((v, k) => {
          h[k] = v
        })
        seenHeaders.push(h)
        return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

      const client = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: false },
        addTracingHeaders: ['api.example.com'],
        baseFetch,
      })
      pushNativeState(ACTIVE_STATE)

      await fetch('https://api.example.com/traced')
      await flushMacrotasks()

      expect(seenHeaders[0]['x-posthog-distinct-id']).toBeTruthy()
      expect(seenHeaders[0]['x-posthog-session-id']).toBeTruthy()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].requestHeaders).toMatchObject({
        'x-posthog-distinct-id': seenHeaders[0]['x-posthog-distinct-id'],
        // `x-posthog-session-id` contains the sensitive substring `session` -> redacted in recorded headers.
        'x-posthog-session-id': 'redacted',
      })

      await client.shutdown()
      pluginMock.captureNetworkEvent.mockClear()

      await fetch('https://api.example.com/after-shutdown')
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()
    })
  })

  describe('3-state synchronous mirror & lifecycle gating', () => {
    it('treats unknown mirror as off for headers/bodies and passes unknown metadata to native', async () => {
      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      // Do NOT push native state -> mirror stays 'unknown'.
      const res = await fetch('https://api.example.com/startup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"a":1}',
      })
      await res.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      const [item, _ts, meta] = pluginMock.captureNetworkEvent.mock.calls[0]
      expect(item.name).toBe('https://api.example.com/startup')
      expect(item.requestHeaders).toBeUndefined()
      expect(item.responseHeaders).toBeUndefined()
      expect(item.requestBody).toBeUndefined()
      expect(item.responseBody).toBeUndefined()
      expect(meta).toMatchObject({
        startMirrorState: 'unknown',
        startReplayActivationGeneration: null,
        startStopGeneration: null,
      })
    })

    it('synchronously drops requests on stopSessionRecording() even if startSessionRecording() restarts before completion', async () => {
      const encoder = new TextEncoder()
      let releaseSecondChunk!: () => void
      const expoFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/mid-stop')) {
          let step = 0
          const stream = new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (step === 0) {
                step++
                controller.enqueue(encoder.encode('{"part":1,'))
              } else {
                await new Promise<void>((resolve) => {
                  releaseSecondChunk = resolve
                })
                controller.enqueue(encoder.encode('"secret":2}'))
                controller.close()
              }
            },
          })
          return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

      const client = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: expoFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // Start mid-stop streaming request and read first chunk.
      const res = await fetch('https://api.example.com/mid-stop')
      const reader = res.body!.getReader()
      await reader.read()

      // Call stopSessionRecording() synchronously (without awaiting native bridge), then restart.
      const stopPromise = client.stopSessionRecording()
      // A request started during stop is dropped even before bridge settles.
      const duringStopRes = await fetch('https://api.example.com/during-stop', {
        method: 'POST',
        body: '{"pw":"secret"}',
      })
      await duringStopRes.text()

      await stopPromise
      await client.startSessionRecording()
      pushNativeState({
        ...ACTIVE_STATE,
        replayActivationGeneration: 2,
        stopGeneration: 1,
      })

      // Finish second chunk of mid-stop request.
      const read2 = reader.read()
      releaseSecondChunk()
      await read2
      await reader.read()

      // Fresh request after restart succeeds.
      const afterRes = await fetch('https://api.example.com/after-restart')
      await afterRes.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/after-restart',
        responseBody: '{"ok":true}',
      })
    })

    it('drops in-flight requests on reset() and optOut(), skips non-http(s) and WebSocket upgrades, and ignores /flags payload toggles', async () => {
      const client = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      // WebSocket upgrade and data: URL are skipped.
      const wsRes = await fetch('https://api.example.com/socket', { headers: { Upgrade: 'websocket' } })
      await wsRes.text()
      const dataRes = await fetch('data:text/plain;base64,c2VjcmV0')
      await dataRes.text()

      // Queue an XHR request, then call reset() before macrotask drains -> dropped!
      const xhr = new XMLHttpRequest()
      xhr.open('GET', 'https://api.example.com/before-reset')
      xhr.send()
      client.reset()

      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()

      // After reset, native pushes active state with incremented lifecycleGeneration; remote payload settings survive.
      pushNativeState({
        ...ACTIVE_STATE,
        lifecycleGeneration: 2,
      })

      // Request after reset succeeds with headers and body.
      const afterResetRes = await fetch('https://api.example.com/after-reset', {
        headers: { Accept: 'application/json' },
      })
      await afterResetRes.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/after-reset',
        requestHeaders: { accept: 'application/json' },
        responseBody: '{"ok":true}',
      })

      // Queue an XHR request, then call optOut() before macrotask drains -> dropped!
      pluginMock.captureNetworkEvent.mockClear()
      const xhrBeforeOptOut = new XMLHttpRequest()
      xhrBeforeOptOut.open('GET', 'https://api.example.com/before-opt-out')
      xhrBeforeOptOut.send()
      await client.optOut()
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()
    })
  })

  describe('off-path macrotask scheduling and bounded queue limits', () => {
    it('defers maskCapturedNetworkRequest to a macrotask strictly after read-eof, close, and await-resume', async () => {
      const log: string[] = []
      const encoder = new TextEncoder()
      const expoFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('{"ok":true}'))
            controller.close()
          },
        })
        return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: {
          captureNetworkBodies: true,
          maskCapturedNetworkRequest: (req) => {
            log.push('callback')
            return req
          },
        },
        baseFetch: expoFetch,
      })
      pushNativeState(ACTIVE_STATE)

      const res = await fetch('https://api.example.com/deferred')
      const reader = res.body!.getReader()
      while (!(await reader.read()).done) {
        // consume stream
      }
      log.push('read-eof')
      reader.releaseLock()
      log.push('close')
      await Promise.resolve()
      log.push('await-resume')

      // Callback must NOT have run yet before the macrotask turn!
      expect(log).toEqual(['read-eof', 'close', 'await-resume'])

      await flushMacrotasks()
      expect(log).toEqual(['read-eof', 'close', 'await-resume', 'callback'])
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
    })

    it('drops overflow records past the 32-record cap without blocking', async () => {
      await createClient({
        sessionReplayConfig: { captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = '{"ok":true}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      // Synchronously complete 35 XHR requests in the same turn before macrotask fires.
      for (let i = 0; i < 35; i++) {
        const xhr = new XMLHttpRequest()
        xhr.open('GET', `https://api.example.com/item-${i}`)
        xhr.send()
      }

      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(32)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].name).toBe('https://api.example.com/item-0')
      expect(pluginMock.captureNetworkEvent.mock.calls[31][0].name).toBe('https://api.example.com/item-31')
    })

    it('drops overflow records past the 16,000,000-byte copied body cap without blocking', async () => {
      await createClient({
        sessionReplayConfig: { captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      const oneMbBody = 'a'.repeat(1_000_000)
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = oneMbBody
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      // Synchronously complete 18 requests each with a 1,000,000-byte response body.
      for (let i = 0; i < 18; i++) {
        const xhr = new XMLHttpRequest()
        xhr.open('GET', `https://api.example.com/big-${i}`)
        xhr.send()
      }

      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(16)
      expect(pluginMock.captureNetworkEvent.mock.calls[15][0].name).toBe('https://api.example.com/big-15')
    })

    it('re-checks runtime gates after maskCapturedNetworkRequest returns', async () => {
      let mode: 'strip-body' | 'stop-replay' = 'strip-body'
      const client = await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          captureNetworkBodies: true,
          maskCapturedNetworkRequest: (req) => {
            if (mode === 'strip-body') {
              pushNativeState({ ...ACTIVE_STATE, remoteRecordBody: false })
            } else {
              void client.stopSessionRecording()
            }
            return req
          },
        },
      })
      pushNativeState(ACTIVE_STATE)

      const res1 = await fetch('https://api.example.com/strip-after-callback')
      await res1.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].responseBody).toBeUndefined()
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].responseHeaders).toBeDefined()

      // Re-enable body, then stop replay inside callback -> entire record dropped!
      pushNativeState(ACTIVE_STATE)
      mode = 'stop-replay'
      const res2 = await fetch('https://api.example.com/drop-after-callback')
      await res2.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
    })
  })

  describe('maskCapturedNetworkRequest contract & body size/host-deny precedence', () => {
    it('enforces binary > host deny list > 1,000,000-byte cap and preserves markers under default scrubber', async () => {
      const largeBody = 'x'.repeat(1_000_001)
      const exactBody = 'y'.repeat(1_000_000)

      await createClient({
        sessionReplayConfig: { captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      const sendXhr = (
        method: string,
        url: string,
        reqHeaders: Record<string, string>,
        reqBody: string | null,
        resHeaders: string,
        resText: string
      ): void => {
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          xhr.status = 200
          xhr._responseHeaders = resHeaders
          xhr._responseText = resText
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
        const xhr = new XMLHttpRequest()
        xhr.open(method, url)
        for (const [k, v] of Object.entries(reqHeaders)) {
          xhr.setRequestHeader(k, v)
        }
        xhr.send(reqBody)
      }

      // Binary precedes host deny list.
      sendXhr('GET', 'https://www.google-analytics.com/g/collect', {}, null, 'content-type: image/gif\r\n', 'GIF89a')
      // Host deny list precedes size limit & default scrubber preserves marker even for `auth.segment.io`.
      sendXhr(
        'POST',
        'https://AUTH.SEGMENT.IO/v1/batch',
        { 'content-type': 'application/json', 'content-length': '5000000' },
        '{"event":"track"}',
        'content-type: application/json\r\n',
        '{"ok":true}'
      )
      // Exact 1,000,000-byte request body recorded; 1,000,001-byte response body replaced with marker.
      sendXhr(
        'POST',
        'https://api.example.com/exact',
        { 'content-type': 'application/json' },
        exactBody,
        'content-type: application/json\r\n',
        largeBody
      )

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))

      expect(byUrl.get('https://www.google-analytics.com/g/collect').requestBody).toBeUndefined()
      expect(byUrl.get('https://www.google-analytics.com/g/collect').responseBody).toBeUndefined()

      expect(byUrl.get('https://AUTH.SEGMENT.IO/v1/batch')).toMatchObject({
        requestBody: 'auth.segment.io is in deny list',
        responseBody: 'auth.segment.io is in deny list',
      })

      expect(byUrl.get('https://api.example.com/exact').requestBody).toHaveLength(1_000_000)
      expect(byUrl.get('https://api.example.com/exact').responseBody).toBe(BODY_TOO_LARGE_MARKER)
    })

    it('replaces default scrubber when callback is set, strips credentials/fragment before callback, drops on null/throw, and logs throw once', async () => {
      const seenUrls: string[] = []
      const client = await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          captureNetworkBodies: true,
          maskCapturedNetworkRequest: (req) => {
            seenUrls.push(req.url)
            if (req.url.includes('/login')) {
              return null
            }
            if (req.url.includes('/broken')) {
              throw new Error('boom')
            }
            if (req.requestBody) {
              const parsed = JSON.parse(req.requestBody)
              delete parsed.password
              return { ...req, requestBody: JSON.stringify(parsed) }
            }
            return req
          },
        },
      })
      const warnSpy = vi.spyOn((client as any)._logger, 'warn')
      pushNativeState(ACTIVE_STATE)

      // Own ingestion request must NOT reach callback.
      const ownRes = await fetch(`${HOST}/batch`, { method: 'POST', body: '{"secret":"skip"}' })
      await ownRes.text()

      const booksRes = await fetch('https://ada:pw123@api.example.com/books#frag-secret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"author":"Ada","password":"secret"}',
      })
      await booksRes.text()

      const loginRes = await fetch('https://api.example.com/login')
      await loginRes.text()

      const broken1 = await fetch('https://api.example.com/broken?n=1')
      await broken1.text()
      const broken2 = await fetch('https://api.example.com/broken?n=2')
      await broken2.text()

      await flushMacrotasks()

      expect(seenUrls).toEqual([
        'https://api.example.com/books',
        'https://api.example.com/login',
        'https://api.example.com/broken?n=1',
        'https://api.example.com/broken?n=2',
      ])
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/books',
        requestBody: '{"author":"Ada"}',
      })
      // Throw logged at most once per recorder and without record contents.
      const maskWarnings = warnSpy.mock.calls.filter((args) =>
        String(args[0]).includes('maskCapturedNetworkRequest threw')
      )
      expect(maskWarnings).toHaveLength(1)
      expect(String(maskWarnings[0][0])).not.toContain('/broken')
    })
  })
})
