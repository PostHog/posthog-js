import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { AppState, Linking, Platform } from 'react-native'
import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHog, PostHogCapturedNetworkRequest, PostHogCustomStorage, PostHogSessionReplayConfig } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import {
  BODY_TOO_LARGE_MARKER,
  BodyCheck,
  cleanRecordedUrl,
  containsPaymentCardNumber,
  containsUsSsn,
  decodeStrictBodyBytes,
  isExcludedBodyContentType,
  isHostOnDenyList,
  isOwnIngestionRequest,
  isSensitiveHeader,
  parseRemoteNetworkCaptureConfig,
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

const pushNativeState = (state: PostHogSessionReplayNetworkState): void => {
  mockState.current = state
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

// Minimal fake FileReader for deterministic testing of XHR responseType='blob' reads in Node vitest.
class FakeFileReader {
  public static instances: FakeFileReader[] = []
  public static mode: 'normal' | 'error' | 'deferred' | 'throw-on-encoding' | 'error-on-encoding' = 'normal'

  public result: string | ArrayBuffer | null = null
  public onload: (() => void) | null = null
  public onerror: (() => void) | null = null
  public onabort: (() => void) | null = null
  public lastEncoding: string | undefined

  private _pendingResolve?: () => void

  constructor() {
    FakeFileReader.instances.push(this)
  }

  readAsText(blob: Blob, encoding?: string): void {
    this.lastEncoding = encoding
    const mode = FakeFileReader.mode
    if (mode === 'throw-on-encoding' && encoding) {
      throw new RangeError(`Unsupported encoding: ${encoding}`)
    }
    if (mode === 'error' || (mode === 'error-on-encoding' && encoding)) {
      queueMicrotask(() => {
        this.onerror?.()
      })
      return
    }
    const finish = async (): Promise<void> => {
      const buf = await blob.arrayBuffer()
      this.result = new TextDecoder(encoding || 'utf-8').decode(buf)
      this.onload?.()
    }
    if (mode === 'deferred') {
      this._pendingResolve = () => {
        void finish()
      }
      return
    }
    void finish()
  }

  flushDeferred(): void {
    this._pendingResolve?.()
  }

  triggerLoad(result: string): void {
    this.result = result
    this.onload?.()
  }

  triggerError(): void {
    this.onerror?.()
  }
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('network-payload-cleaner pure rules', () => {
  const remoteFlags = (value: unknown) =>
    parseRemoteNetworkCaptureConfig({
      capturePerformance: { network_timing: value },
      sessionRecording: { networkPayloadCapture: { recordHeaders: value, recordBody: value } },
    })

  it.each([[1], ['true'], ['false'], [{}], [[]], [null], [undefined], [false]])(
    'keeps remote network capture off for the value %j',
    (value) => {
      expect(remoteFlags(value)).toEqual({
        remoteNetworkTimingEnabled: false,
        remoteRecordHeaders: false,
        remoteRecordBody: false,
      })
      expect(parseRemoteNetworkCaptureConfig({ capturePerformance: value }).remoteNetworkTimingEnabled).toBe(false)
    }
  )

  it('turns remote network capture on for true', () => {
    expect(remoteFlags(true)).toEqual({
      remoteNetworkTimingEnabled: true,
      remoteRecordHeaders: true,
      remoteRecordBody: true,
    })
  })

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
    expect(check('https://us.i.posthog.com/api/conversations/v1/widget/abc')).toBe(false)
    expect(check('https://us.i.posthog.com/custom-s/', HOST, '/custom-s/')).toBe(true)
    expect(check('https://us.i.posthog.com/s/', HOST, '/custom-s/')).toBe(false)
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

describe('BodyCheck', () => {
  type Payload = ConstructorParameters<typeof BodyCheck>[0]

  const run = (payload: Payload, useScrubber = true): { result: string | undefined; steps: number } => {
    const check = new BodyCheck(payload, 'Response', useScrubber)
    let steps = 1
    while (!check.step()) {
      steps += 1
    }
    return { result: check.result, steps }
  }
  const textPayload = (value: string): Payload => ({ kind: 'text', value, byteLength: value.length })
  const bytesPayload = (bytes: Uint8Array, contentType?: string): Payload => ({
    kind: 'bytes',
    bytes,
    contentType,
    byteLength: bytes.byteLength,
  })

  // A fixed seed, so that a failure repeats.
  const createRandom = (seed: number): ((below: number) => number) => {
    let state = seed
    return (below) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0
      return Math.floor((state / 2 ** 32) * below)
    }
  }
  const pick = <T>(random: (below: number) => number, items: readonly T[]): T => items[random(items.length)]

  const FILLER = ['.', ',', '"', '\n', '\t', '/', 'é', '中', '😀', 'x', 'a.b', '1.', '7,', ' ', '\u2028', '=']
  const SENSITIVE = [
    ['4242 4242 4242 4242', '4242424242424242', '4242+4242+4242+4242', '4242%204242%2B4242%2D4242'],
    ['4242\u00a04242\u00a04242\u00a04242', '4242\\u00a04242\\u00a04242\\u00a04242', '4 2 4 2 4 2 4 2 4 2 4 2 4 2 4 2'],
    ['%34%32%34%32%34%32%34%32%34%32%34%32%34%32%34%32', '4242%2520424242424242', '%C2%A04242424242424242'],
    ['123-45-6789', '123456789', '_123-45-6789', '\\u0031\\u0032\\u0033-45-6789', '%5Cu0031%5Cu003223-45-6789'],
    ['password', 'ToKeN', 'mysql_pwd', 'private_key', 'api%5Fkey', '\\u0074oken', 'pass%77ord', 'se\\\\u0063ret'],
    ['to\u212aen', 'TO\u212aEN', 'api_\u212aey', '\\u212a', 'cred\u0130entials', 'to\u017fken', 'aut\u212a'],
    ['4242 4242 4242 4241', 'x4242424242424242x', '000-45-6789', 'pass.word', 'to\\nken', '%', '\\', '%2', '\\u00'],
  ].flat()

  // The only places to cut are the escapes of punctuation.
  const ENCODED_FILLER = [
    ['%22', '%2522', '%252522', '%2C', '%2c', '%253A', '%7B', '%257d', '%2F', '%C2%22', '%C2%2522', '%25C2%2522'],
    ['%C2', '%25C2', '%25', '%2525', '%20', '%2520', '%5C', '%2B', '%2', '%'],
    ['\\', '+', '-', '_', 'x', '7', '42', 'u00'],
  ].flat()
  const ENCODED_SENSITIVE = [
    ...SENSITIVE,
    ...['+4242+4242+4242+4242+', '%204000%200000%200000%200002%20', '%2520123-45-6789+', ' 252-53-1234%20'],
    ...['%2522password%2522', 'pass%2577ord', '%5Cu0074oken', '%25C2%25A04242%25C2%25A0424242424242', '%221234567%22'],
  ]

  const HEX_FILLER = [...'0123456789abcdef']
  const BASE64URL_FILLER = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_']
  // No card number starts with these digits.
  const LIST_FILLER = ['1-', '9-', '99-', '7%20', '19%2B', '9%2520', '0%C2%A0', '7 ', 'ab%20', 'x1+']

  // `pastCut` moves the sensitive text along with cuts that come later than a multiple of the part length.
  const randomText = (
    random: (below: number) => number,
    filler = FILLER,
    sensitive = SENSITIVE,
    pastCut = 0,
    oneIn = 30
  ): string => {
    const parts: string[] = []
    let length = 0
    const end = 13_000 + random(16_000)
    while (length < end) {
      // Around each multiple of the part length, where the text is cut.
      const untilCut = 4_096 - ((length + 4_096 - pastCut) % 4_096)
      const next = untilCut <= 40 + pastCut && random(oneIn) === 0 ? pick(random, sensitive) : pick(random, filler)
      parts.push(next)
      length += next.length
    }
    return parts.join('')
  }

  it.each([
    ['text', 1_500, FILLER, SENSITIVE, 0, 30],
    ['percent-encoded text', 500, ENCODED_FILLER, ENCODED_SENSITIVE, 0, 30],
    ['hex text', 600, HEX_FILLER, ENCODED_SENSITIVE, 400, 1_500],
    ['base64url text', 600, BASE64URL_FILLER, ENCODED_SENSITIVE, 400, 1_500],
    ['list', 400, LIST_FILLER, ENCODED_SENSITIVE, 400, 500],
  ])(
    'finds in the parts of a %s what the scrubber finds in the whole text',
    (_name, rounds, filler, sensitive, ...cut) => {
      const random = createRandom(1)
      const results = new Map<string, number>()
      for (let i = 0; i < rounds; i++) {
        const text = randomText(random, filler, sensitive, ...cut)
        const expected = scrubBodyText(text, 'Response')
        const { result, steps } = run(textPayload(text))
        if (result !== expected) {
          throw new Error(`Round ${i}: got ${result?.slice(0, 100)}, expected ${expected.slice(0, 100)}`)
        }
        expect(steps).toBeGreaterThan(1)
        const kind = expected === text ? 'unchanged' : expected
        results.set(kind, (results.get(kind) ?? 0) + 1)
      }
      expect(results.get('unchanged')).toBeGreaterThan(50)
      expect(results.get('[SessionRecording] Response body redacted')).toBeGreaterThan(50)
      expect(results.size).toBeGreaterThan(6)
    }
  )

  it.each([
    ['a card number after a keyword', ['password', '4242424242424242'], '[SessionRecording] Response body redacted'],
    [
      'the first keyword of the list after another one',
      ['token', 'secret', 'auth'],
      '[SessionRecording] Response body redacted as might contain: secret',
    ],
  ])('names %s in a later part', (_name, words, expected) => {
    const text = words.map((word) => `"${word}"${'.'.repeat(5_000)}`).join('')
    expect(scrubBodyText(text, 'Response')).toBe(expected)
    expect(run(textPayload(text)).result).toBe(expected)
  })

  it('keeps a deny list marker whose host has a keyword and is longer than a part', () => {
    const marker = `auth.${'a.'.repeat(6_000)}segment.io is in deny list`
    expect(scrubBodyText(marker, 'Response')).toBe(marker)
    expect(run(textPayload(marker))).toEqual({ result: marker, steps: 2 })
  })

  it('leaves a text with a control character in any part out, and does not scrub for a mask callback', () => {
    const text = `password${'.'.repeat(20_000)}`
    expect(run(textPayload(text), false).result).toBe(text)
    for (const useScrubber of [true, false]) {
      expect(run(textPayload(`${text}\u0001`), useScrubber).result).toBeUndefined()
      expect(run(textPayload(`\u0001${text}`), useScrubber).result).toBeUndefined()
    }
  })

  it('takes one step for a small body and for a text that cannot be cut', () => {
    expect(run(textPayload('{"ok":true}')).steps).toBe(1)
    expect(run(bytesPayload(new TextEncoder().encode('{"ok":true}'))).steps).toBe(1)
    expect(run(textPayload('1'.repeat(20_000))).steps).toBe(1)
  })

  it.each([
    ['hex', '0a1b2c3d'],
    ['base64url', 'aZ0_x-9Q'],
    ['numbers with hyphens', '1-2-3-'],
    ['numbers with encoded spaces', '1%202%20'],
    ['numbers with encoded non-breaking spaces', '1%C2%A02%25C2%25A0'],
    ['numbers with escaped line breaks', '1\\n'],
    ['numbers with encoded line breaks', '1%0A'],
    ['words with encoded spaces', 'word%20list%20'],
    ['encoded text that is not ASCII', '%D0%BF%D1%80'],
    ['escaped text that is not ASCII', '\\u043f\\u0440'],
    ['hex with long numbers', `${'7'.repeat(9_000)}${'0a1b2c3d'.repeat(2_625)}`],
  ])('cuts a body of 900,000 characters of %s', (_name, words) => {
    const text = `{"data":"${words.repeat(Math.ceil(900_000 / words.length))}"}`
    const { result, steps } = run(textPayload(text))
    expect(result === text).toBe(true)
    // Without long numbers, a part and what it shares with the next one take at most 4,300 characters.
    expect(steps).toBeGreaterThan(words.length > 100 ? 150 : 209)
  })

  it.each([
    ['hex', '0a1b2c3d'],
    ['base64url', 'aZ0_x-9Q'],
    ['numbers with hyphens', '1-9-'],
    ['numbers with encoded spaces', '1%209%20'],
  ])('finds in the parts of %s what the scrubber finds wherever the cut is', (_name, words) => {
    const values = [
      ...['g4000000000000002g', '-4000000000000002-', ' 4000 0000 0000 0002 ', '%204000%200000%200000%200002%20'],
      ...['4000000000000000006'.split('').join('-'), 'g123-45-6789 ', 'g123-45-6789g', '-1234567890-', '+123456789+'],
      ...['credentials', 'mysql_pwd', 'g%5Cu0074okeng', 'g%2525255Cu0063redentials', 'gto\\u212aeng', 'to\u212aen'],
      ' 4000%C2%A00000%25C2%25A00000%C2%A00002 ',
    ]
    const filler = words.repeat(1_200)
    const found = new Set<string>()
    for (const value of values) {
      for (let start = 4_096 - value.length; start <= 4_130; start++) {
        const text = `${filler.slice(0, start)}${value}${filler.slice(0, 4_500)}.`
        const expected = scrubBodyText(text, 'Response')
        expect(run(textPayload(text)).result, `${value} at ${start}`).toBe(expected)
        if (expected !== text) {
          found.add(value)
        }
      }
    }
    expect(found.size).toBeGreaterThan(10)
    expect(found.size).toBeLessThan(values.length)
  })

  it.each([1, 2, 3])('cuts JSON without dots that is percent-encoded %i times', (times) => {
    const encode = (value: string): string =>
      `data=${Array.from({ length: times }).reduce<string>((encoded) => encodeURIComponent(encoded), value)}`
    const json = JSON.stringify(Array.from({ length: 1_000 }, (_, id) => ({ id, name: `a${id} b` })))
    const text = encode(json)
    const { result, steps } = run(textPayload(text))
    expect(result).toBe(text)
    // Every part ends at the first escaped quote, comma, colon or brace after its length.
    expect(steps).toBeGreaterThanOrEqual(Math.floor(text.length / (4_096 + 50)))
    expect(run(textPayload(encode(`${json}"4242 4242 4242 4242"`))).result).toBe(
      '[SessionRecording] Response body redacted'
    )
  })

  it.each([
    ['a list of numbers', '1+2+3+'],
    ['numbers with many spaces between them', `1${' '.repeat(226)}`],
    ['words that are longer than two parts', `${'x'.repeat(8_200)}.`],
  ])('does not scan the rest of the text for each part of %s', (_name, words) => {
    const text = words.repeat(Math.ceil(250_000 / words.length))
    const exec = RegExp.prototype.exec
    let scanned = 0
    // Also called by String.prototype.search().
    const spy = vi.spyOn(RegExp.prototype, 'exec').mockImplementation(function (this: RegExp, value: string) {
      const from = this.global ? this.lastIndex : 0
      const match = exec.call(this, value)
      scanned += (match ? match.index : value.length) - from
      return match
    })
    try {
      run(textPayload(text), false)
    } finally {
      spy.mockRestore()
    }
    expect(scanned).toBeGreaterThan(0)
    expect(scanned).toBeLessThan(3 * text.length)
  })

  it.each([' ', '+'])('cuts a long list of numbers with %j between them, without losing a card number', (separator) => {
    // Of these digits and the 9s around them, only the whole card passes the check.
    const cards = ['4000000000000002', '4000 0000 0000 0002', '4000000000000000006'.split('').join(' ')]
    for (const card of cards) {
      // The first cut is at 4,096, so every one of these cards ends or starts at another distance from it.
      for (let start = 4_055; start <= 4_100; start++) {
        const before = (start % 2 === 0 ? '' : '99 ') + '9 '.repeat(Math.floor((start - 1) / 2))
        const text = `${before.slice(0, start - 1)} ${card}${' 9'.repeat(10_000)}`.split(' ').join(separator)
        const { result, steps } = run(textPayload(text))
        expect(result, `${card} at ${start}`).toBe('[SessionRecording] Response body redacted')
        expect(steps).toBe(5)
      }
    }
    const list = '1 9 '.repeat(6_000).split(' ').join(separator)
    expect(run(textPayload(list))).toEqual({ result: list, steps: 5 })
  })

  describe.each([
    ['with TextDecoder', globalThis.TextDecoder],
    ['without TextDecoder', undefined],
  ])('bytes %s', (_name, decoder) => {
    const originalTextDecoder = globalThis.TextDecoder
    beforeEach(() => {
      globalThis.TextDecoder = decoder as typeof TextDecoder
    })
    afterEach(() => {
      globalThis.TextDecoder = originalTextDecoder
    })

    it('decode in parts to what they decode to as a whole', () => {
      const random = createRandom(2)
      // U+FFFD makes decodeStrictBodyBytes() use its own decoder, which keeps a leading U+FEFF. So not both in one body.
      const alphabets = ['\ufeff', '\ufffd'].map((character) => ['a', '.', 'é', '中', '😀', '\uff01', character])
      let undecodable = 0
      for (let i = 0; i < 200; i++) {
        const characters = pick(random, alphabets)
        const text = Array.from({ length: 6_000 }, () => pick(random, characters)).join('')
        const bytes = new TextEncoder().encode(text)
        if (random(3) === 0) {
          bytes[pick(random, [0, 4_094, 4_095, 4_096, 4_097, 4_098, bytes.length - 1])] = pick(
            random,
            [0xff, 0x80, 0xe4, 1]
          )
        }
        const expected = decodeStrictBodyBytes(bytes)
        undecodable += expected === undefined ? 1 : 0
        const { result, steps } = run(bytesPayload(bytes), false)
        if (result !== expected) {
          throw new Error(`Round ${i} decodes differently`)
        }
        expect(steps > 2 || expected === undefined).toBe(true)
      }
      expect(undecodable).toBeGreaterThan(20)
      expect(undecodable).toBeLessThan(180)
    })
  })

  it('decodes another charset in one step', () => {
    const text = '中.'.repeat(5_000)
    const bytes = new Uint8Array(new Uint16Array([...text].map((character) => character.charCodeAt(0))).buffer)
    expect(run(bytesPayload(bytes, 'text/plain; charset=utf-16le'), false).result).toBe(text)
  })
})

describe('React Native JS network headers & bodies capture', () => {
  vi.useRealTimers()
  const originalPlatform = Platform.OS
  const originalFetch = globalThis.fetch
  const originalXhr = globalThis.XMLHttpRequest
  const originalFileReader = globalThis.FileReader
  const originalTextDecoder = globalThis.TextDecoder
  const originalBlob = globalThis.Blob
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
    FakeFileReader.instances = []
    FakeFileReader.mode = 'normal'
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await posthog?.shutdown()
    posthog = undefined
    Platform.OS = originalPlatform
    globalThis.fetch = originalFetch
    globalThis.XMLHttpRequest = originalXhr
    globalThis.FileReader = originalFileReader
    globalThis.TextDecoder = originalTextDecoder
    globalThis.Blob = originalBlob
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
      const networkPayloadCapture = { recordHeaders: false, recordBody: false }
      const client = await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          captureNetworkBodies: false,
          maskCapturedNetworkRequest: (req) => (req.url.includes('/login') ? null : req),
        },
        remoteConfig: {
          capturePerformance: { network_timing: true },
          sessionRecording: { endpoint: '/s/', networkPayloadCapture },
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

      networkPayloadCapture.recordHeaders = true
      await client.reloadRemoteConfigAsync()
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

    it('drops in-flight requests on reset() and optOut(), and skips non-http(s) and WebSocket upgrades', async () => {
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

      client.getSessionId()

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

      await waitForExpect(15_000, () =>
        expect(pluginMock.captureNetworkEvent.mock.calls.length).toBeGreaterThanOrEqual(16)
      )
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(16)
      expect(pluginMock.captureNetworkEvent.mock.calls[15][0].name).toBe('https://api.example.com/big-15')
    }, 20_000)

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

      await waitForExpect(5_000, () => expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(3))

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

    it('gives maskCapturedNetworkRequest headers that are already redacted', async () => {
      const seen: PostHogCapturedNetworkRequest[] = []
      await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          maskCapturedNetworkRequest: (req) => {
            // A copy, so that a redaction after the callback cannot change it.
            seen.push(JSON.parse(JSON.stringify(req)))
            return req
          },
        },
      })
      pushNativeState(ACTIVE_STATE)
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'Set-Cookie: sid=secret\r\nVary: Origin\r\n'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      const xhr = new XMLHttpRequest()
      xhr.open('GET', 'https://api.example.com/items')
      xhr.setRequestHeader('Authorization', 'Bearer secret')
      xhr.setRequestHeader('X-Gist-Encoded-User-Token', 'secret')
      xhr.setRequestHeader('Content-Type', 'application/json')
      xhr.send()
      await flushMacrotasks()

      expect(seen).toHaveLength(1)
      expect(seen[0].requestHeaders).toEqual({
        authorization: 'redacted',
        'x-gist-encoded-user-token': 'redacted',
        'content-type': 'application/json',
      })
      expect(seen[0].responseHeaders).toEqual({ 'set-cookie': 'redacted', vary: 'Origin' })
    })

    it.each<[string, (req: PostHogCapturedNetworkRequest) => PostHogCapturedNetworkRequest, number | undefined]>([
      ['a changed time', (req) => ({ ...req, timestamp: 1_760_000_000_000 }), 1_760_000_000_000],
      ['the epoch', (req) => ({ ...req, timestamp: 0 }), 0],
      ['NaN', (req) => ({ ...req, timestamp: NaN }), undefined],
      ['Infinity', (req) => ({ ...req, timestamp: Infinity }), undefined],
      ['a string', (req) => ({ ...req, timestamp: '1760000000000' as unknown as number }), undefined],
      ['no time', ({ timestamp: _timestamp, ...req }) => req, undefined],
      [
        'a getter with another answer each time',
        (req) => {
          let reads = 0
          return {
            ...req,
            get timestamp(): number {
              return ++reads
            },
          }
        },
        1,
      ],
    ])('gives the record and its request one time when the callback returns %s', async (_name, mask, expected) => {
      let startTime: number | undefined
      await createClient({
        sessionReplayConfig: {
          maskCapturedNetworkRequest: (req) => {
            startTime = req.timestamp
            return mask(req)
          },
        },
      })
      pushNativeState(ACTIVE_STATE)

      await (await fetch('https://api.example.com/items')).text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      const [item, timestampMs] = pluginMock.captureNetworkEvent.mock.calls[0]
      expect(startTime).toBeGreaterThan(0)
      expect([item.timestamp, timestampMs]).toEqual([expected ?? startTime, expected ?? startTime])
    })

    it('drops a record whose maskCapturedNetworkRequest returns a revoked Proxy or throwing getter without stalling subsequent queued records', async () => {
      const client = await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          captureNetworkBodies: true,
          maskCapturedNetworkRequest: (req) => {
            if (req.url.includes('/revoked')) {
              const { proxy, revoke } = Proxy.revocable(req, {})
              revoke()
              return proxy
            }
            if (req.url.includes('/throwing-getter')) {
              return {
                ...req,
                get responseHeaders(): Record<string, string> {
                  throw new Error('getter-boom')
                },
              }
            }
            return req
          },
        },
      })
      const warnSpy = vi.spyOn((client as any)._logger, 'warn')
      pushNativeState(ACTIVE_STATE)

      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = '{"ok":true}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      // Queue all three in the same turn so they drain in a single _drainQueue() loop.
      for (const path of ['/revoked', '/throwing-getter', '/valid-after']) {
        const xhr = new XMLHttpRequest()
        xhr.open('GET', `https://api.example.com${path}`)
        xhr.send()
      }

      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/valid-after',
        responseBody: '{"ok":true}',
      })
      const maskWarnings = warnSpy.mock.calls.filter((args) =>
        String(args[0]).includes('maskCapturedNetworkRequest threw')
      )
      expect(maskWarnings).toHaveLength(1)
    })

    it('drops locally without invoking maskCapturedNetworkRequest while mirror is unknown, but still captures requests started while unknown that complete after native pushes active', async () => {
      const maskSpy = vi.fn((req: PostHogCapturedNetworkRequest) => req)
      await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          captureNetworkBodies: true,
          maskCapturedNetworkRequest: maskSpy,
        },
      })
      // Mirror is still 'unknown'.

      // 1. Request that starts and completes while mirror is unknown -> dropped locally, callback never called.
      const resWhileUnknown = await fetch('https://api.example.com/completes-while-unknown')
      await resWhileUnknown.text()
      await flushMacrotasks()

      expect(maskSpy).not.toHaveBeenCalled()
      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()

      // 2. Request that starts while mirror is unknown, then completes AFTER native pushes ACTIVE_STATE.
      let finishXhr!: () => void
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        finishXhr = () => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr._responseText = '{"late":true}'
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
      }
      const xhr = new XMLHttpRequest()
      xhr.open('GET', 'https://api.example.com/completes-after-active')
      xhr.send()

      pushNativeState(ACTIVE_STATE)
      finishXhr()
      await flushMacrotasks()

      expect(maskSpy).toHaveBeenCalledTimes(1)
      expect(maskSpy.mock.calls[0][0].url).toBe('https://api.example.com/completes-after-active')
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].name).toBe(
        'https://api.example.com/completes-after-active'
      )
      expect(pluginMock.captureNetworkEvent.mock.calls[0][2]).toMatchObject({
        startMirrorState: 'unknown',
      })
    })
  })

  describe('request bodies that are bytes in memory', () => {
    const JSON_BYTES = new TextEncoder().encode('{"a":1}')
    const TOO_LARGE = new Uint8Array(1_000_001).fill(0x61)
    const inBuffer = (bytes: Uint8Array): { buffer: ArrayBuffer; offset: number } => {
      const padded = new Uint8Array(bytes.length + 8).fill(0x78)
      padded.set(bytes, 4)
      return { buffer: padded.buffer, offset: 4 }
    }
    const detached = (): ArrayBuffer => {
      const buffer = new ArrayBuffer(7)
      structuredClone(buffer, { transfer: [buffer] })
      return buffer
    }

    const post = async (via: string, url: string, body: unknown, contentType = 'application/json'): Promise<void> => {
      if (via === 'fetch') {
        const response = fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': contentType },
          body: body as BodyInit,
        })
        await (await response).text()
        return
      }
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url)
      xhr.setRequestHeader('Content-Type', contentType)
      xhr.send(body as XMLHttpRequestBodyInit)
    }

    const recordedBody = async (via: string, body: unknown, url = 'https://api.example.com/items', type?: string) => {
      await createClient({ sessionReplayConfig: { captureNetworkBodies: true } })
      pushNativeState(ACTIVE_STATE)
      await post(via, url, body, type)
      // A body of the size limit can take several macrotasks.
      await waitForExpect(5_000, () => expect(pluginMock.captureNetworkEvent).toHaveBeenCalled())
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      return pluginMock.captureNetworkEvent.mock.calls[0][0].requestBody
    }

    describe.each(['fetch', 'XMLHttpRequest'])('through %s', (via) => {
      it.each<[string, () => unknown]>([
        ['a Uint8Array', () => JSON_BYTES.slice()],
        ['an ArrayBuffer', () => JSON_BYTES.slice().buffer],
        [
          'a view of a part of its buffer',
          () => {
            const { buffer, offset } = inBuffer(JSON_BYTES)
            return new Uint8Array(buffer, offset, JSON_BYTES.length)
          },
        ],
        [
          'a DataView of a part of its buffer',
          () => {
            const { buffer, offset } = inBuffer(JSON_BYTES)
            return new DataView(buffer, offset, JSON_BYTES.length)
          },
        ],
      ])('records %s as text', async (_name, makeBody) => {
        expect(await recordedBody(via, makeBody())).toBe('{"a":1}')
      })

      it.each<[string, () => unknown, string | undefined]>([
        ['the marker for more than the size limit', () => TOO_LARGE, BODY_TOO_LARGE_MARKER],
        ['a body of exactly the size limit', () => TOO_LARGE.slice(1), 'a'.repeat(1_000_000)],
        ['nothing for bytes that are not text', () => new Uint8Array([0xff, 0xfe]), undefined],
        ['nothing for no bytes', () => new Uint8Array(0), undefined],
        ['nothing for a detached buffer', detached, undefined],
        [
          'nothing for a view of a detached buffer',
          () => {
            const body = JSON_BYTES.slice()
            structuredClone(body.buffer, { transfer: [body.buffer] })
            return body
          },
          undefined,
        ],
        [
          'nothing for a view that its buffer became too small for',
          () => {
            const buffer = new (ArrayBuffer as any)(8, { maxByteLength: 8 })
            const body = new Uint8Array(buffer, 4, 4)
            buffer.resize(2)
            return body
          },
          undefined,
        ],
        ['nothing for a Blob', () => new Blob(['{"a":1}']), undefined],
        ['nothing for a file', () => ({ uri: 'file:///a.json' }), undefined],
      ])('records %s', async (_name, makeBody, expected) => {
        expect(await recordedBody(via, makeBody(), undefined, 'text/plain')).toBe(expected)
      })

      it('records the marker for a denied host', async () => {
        expect(await recordedBody(via, JSON_BYTES.slice(), 'https://api.segment.io/v1/batch')).toBe(
          'api.segment.io is in deny list'
        )
      })

      it('records nothing for a content type that is never recorded', async () => {
        expect(await recordedBody(via, JSON_BYTES.slice(), undefined, 'application/octet-stream')).toBeUndefined()
      })
    })

    it('records the bytes that were sent when the app reuses the buffer', async () => {
      await createClient({ sessionReplayConfig: { captureNetworkBodies: true } })
      pushNativeState(ACTIVE_STATE)
      const body = JSON_BYTES.slice()
      const pending = post('fetch', 'https://api.example.com/items', body)
      body.fill(0x20)
      await pending
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item.requestBody)).toEqual(['{"a":1}'])
    })

    it('scrubs them like other text', async () => {
      expect(await recordedBody('fetch', new TextEncoder().encode('{"password":"hunter2"}'))).not.toContain('hunter2')
    })

    it('counts them against the byte limit', async () => {
      await createClient({ sessionReplayConfig: { captureNetworkBodies: true } })
      pushNativeState(ACTIVE_STATE)
      const body = TOO_LARGE.slice(1)
      for (let i = 0; i < 18; i++) {
        void post('XMLHttpRequest', `https://api.example.com/big-${i}`, body, 'text/plain')
      }
      await waitForExpect(15_000, () =>
        expect(pluginMock.captureNetworkEvent.mock.calls.length).toBeGreaterThanOrEqual(15)
      )
      await flushMacrotasks()
      // 15 and not 16, as the 11 bytes of each response count too.
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(15)
    }, 20_000)

    describe('copies for requests that have not ended', () => {
      const REMOTE_CONFIG = {
        capturePerformance: true,
        sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
        hasFeatureFlags: false,
      }
      const LARGE = TOO_LARGE.slice(1)
      const originalSlice = Uint8Array.prototype.slice
      const originalWeakRef = globalThis.WeakRef
      let collectGarbage: () => void
      let copies: WeakRef<Uint8Array>[]
      let xhrs: FakeXMLHttpRequest[]
      let respond: (url: string, init?: RequestInit) => Promise<unknown>

      const countCopies = async (): Promise<number> => {
        // A WeakRef keeps its target until the task that made or read it has ended.
        await flushMacrotasks()
        collectGarbage()
        return copies.filter((copy) => copy.deref() !== undefined).length
      }
      const startUpload = (name: string, body: unknown = LARGE): FakeXMLHttpRequest => {
        void post('XMLHttpRequest', `https://api.example.com/${name}`, body, 'text/plain')
        return xhrs[xhrs.length - 1]
      }
      const upload = async (name: string): Promise<Response> =>
        fetch(`https://api.example.com/${name}`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: LARGE,
        })
      // An image, so that no response body takes room.
      const finish = (xhr: FakeXMLHttpRequest, event = 'load'): void => {
        xhr.status = event === 'load' ? 200 : 0
        xhr._responseHeaders = 'content-type: image/png\r\n'
        xhr._dispatch(event)
        xhr._dispatch('loadend')
      }
      const recordedItem = async (name: string): Promise<any> => {
        const find = () =>
          pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item).find((item) => item.name.endsWith(`/${name}`))
        await waitForExpect(5_000, () => expect(find()).toBeDefined())
        return find()
      }

      beforeEach(async () => {
        setFlagsFromString('--expose-gc')
        collectGarbage = runInNewContext('gc')
        copies = []
        xhrs = []
        respond = async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
        Uint8Array.prototype.slice = function (...args) {
          const copy = originalSlice.apply(this, args)
          if (copy.length === LARGE.length) {
            copies.push(new originalWeakRef(copy))
          }
          return copy
        }
        await createClient({
          // The callback replaces the scrubber, which is slow for bodies of this size.
          sessionReplayConfig: { captureNetworkBodies: true, maskCapturedNetworkRequest: (request) => request },
          baseFetch: ((url: string, init?: RequestInit) =>
            url.includes('api.example.com')
              ? respond(url, init)
              : Promise.resolve(new Response(JSON.stringify(REMOTE_CONFIG)))) as unknown as typeof fetch,
        })
        pushNativeState(ACTIVE_STATE)
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          xhrs.push(xhr)
        }
      })

      afterEach(() => {
        Uint8Array.prototype.slice = originalSlice
        globalThis.WeakRef = originalWeakRef
      })

      it.each<[string, () => unknown, number]>([
        ['bytes', () => LARGE, 4],
        ['URLSearchParams', () => new URLSearchParams({ d: 'a'.repeat(999_998) }), 4],
        ['strings, which are not copies', () => 'a'.repeat(1_000_000), 0],
      ])(
        'drops the oldest over the byte limit, for %s',
        async (_name, makeBody, dropped) => {
          for (let i = 0; i < 20; i++) {
            startUpload(`upload-${i}`, makeBody())
          }
          expect(await countCopies()).toBe(makeBody() === LARGE ? 16 : 0)
          const hasBody: boolean[] = []
          for (const [i, xhr] of xhrs.entries()) {
            finish(xhr)
            hasBody.push((await recordedItem(`upload-${i}`)).requestBody !== undefined)
          }
          expect(hasBody).toEqual(Array.from({ length: 20 }, (_unused, i) => i >= dropped))
        },
        20_000
      )

      it.each<[string, (client: PostHog) => unknown]>([
        ['stopSessionRecording()', (client) => client.stopSessionRecording()],
        ['reset()', (client) => client.reset()],
        ['optOut()', (client) => client.optOut()],
        ['shutdown()', (client) => client.shutdown()],
      ])('are gone after %s', async (_name, end) => {
        const unanswered: unknown[] = []
        respond = () => new Promise((resolve) => unanswered.push(resolve))
        for (let i = 0; i < 3; i++) {
          startUpload(`upload-${i}`)
          void upload(`fetch-${i}`)
        }
        expect(await countCopies()).toBe(6)
        await end(posthog!)
        expect(await countCopies()).toBe(0)
        // Both kept until here, so the copies are not gone because their requests are.
        expect([xhrs.length, unanswered.length]).toEqual([3, 3])
      })

      it.each([
        // The last one can still be on the stack.
        ['are not kept', true, 1],
        ['stay within the limit without WeakRef', false, 16],
      ])('of responses that the app drops unread %s', async (_name, hasWeakRef, limit) => {
        if (!hasWeakRef) {
          Reflect.deleteProperty(globalThis, 'WeakRef')
        }
        for (let i = 0; i < 20; i++) {
          await upload(`unread-${i}`)
        }
        expect(await countCopies()).toBeLessThanOrEqual(limit)
        await (await upload('read')).text()
        expect((await recordedItem('read')).requestBody).toHaveLength(LARGE.length)
      })

      it('of responses that the app dropped unread take no room from an upload that still runs', async () => {
        const slow = startUpload('slow')
        for (let i = 0; i < 15; i++) {
          await upload(`unread-${i}`)
        }
        // The upload, and the last one, which can still be on the stack.
        expect(await countCopies()).toBeLessThanOrEqual(2)
        await upload('last')
        finish(slow)
        expect((await recordedItem('slow')).requestBody).toHaveLength(LARGE.length)
      })

      const viaXhr = async (url: string, init?: RequestInit): Promise<unknown> => {
        await Promise.resolve()
        const xhr = new XMLHttpRequest()
        xhr.open('POST', url)
        xhr.send(init?.body as XMLHttpRequestBodyInit)
        finish(xhrs[xhrs.length - 1])
        return { ok: true, status: 200, headers: new Headers(), _bodyInit: '' }
      }
      it.each<[string, () => Promise<unknown>]>([
        ['an XMLHttpRequest that loads', async () => finish(startUpload('other'))],
        ['an XMLHttpRequest that fails', async () => finish(startUpload('other'), 'error')],
        ['an XMLHttpRequest that is aborted', async () => finish(startUpload('other'), 'abort')],
        ['a fetch that is read', async () => (await upload('other')).text()],
        ['a fetch that is cancelled', async () => (await upload('other')).body!.cancel()],
        [
          'a fetch without a response body',
          async () => {
            respond = async () => new Response(null, { status: 204 })
            await upload('other')
          },
        ],
        [
          'a fetch that fails',
          async () => {
            respond = async () => Promise.reject(new Error('offline'))
            await expect(upload('other')).rejects.toThrow('offline')
          },
        ],
        [
          'a fetch whose XMLHttpRequest is recorded',
          async () => {
            respond = viaXhr
            await upload('other')
          },
        ],
        [
          'a fetch whose synchronous XMLHttpRequest for another URL is recorded',
          async () => {
            respond = (url, init) => {
              const xhr = new XMLHttpRequest()
              xhr.open('POST', `${url}?v=2`)
              xhr.send(init?.body as XMLHttpRequestBodyInit)
              finish(xhrs[xhrs.length - 1])
              return Promise.resolve({ ok: true, status: 200, headers: new Headers(), _bodyInit: '' })
            }
            await upload('other')
          },
        ],
      ])(
        'make room again after %s',
        async (_name, endAnother) => {
          const slow = startUpload('slow')
          // Enough to pass the limit also with only those that the full queue drops.
          for (let i = 0; i < 35; i++) {
            await endAnother()
          }
          // The queue takes 15 or 16 of them, and has to have room for the slow one.
          await waitForExpect(10_000, () =>
            expect(pluginMock.captureNetworkEvent.mock.calls.length).toBeGreaterThanOrEqual(15)
          )
          finish(slow)
          expect((await recordedItem('slow')).requestBody).toHaveLength(LARGE.length)
        },
        20_000
      )
    })
  })

  describe('PR #6353 review fixes: blob FileReader, async pre-wrapped fetch dedupe, fast size cap, and missing TextDecoder/Blob guards', () => {
    it('reads eligible XHR responseType="blob" bodies via FileReader without touching xhr.responseText and preserves loadend duration', async () => {
      globalThis.FileReader = FakeFileReader as unknown as typeof FileReader
      FakeFileReader.mode = 'deferred'

      // Simulate RN whatwg-fetch: sets xhr.responseType = 'blob' and populates xhr.response = new Blob(...)
      const rnWhatwgFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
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
          xhr.responseType = 'blob'
          xhr.open(init?.method ?? 'GET', url)
          xhr.addEventListener('loadend', () => {
            resolve(new Response(xhr.response, { status: xhr.status }))
          })
          xhr.send((init?.body as any) ?? null)
        })
      }) as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: rnWhatwgFetch,
      })
      pushNativeState(ACTIVE_STATE)

      let capturedXhr!: FakeXMLHttpRequest
      const nowSpy = vi.spyOn(Date, 'now')
      let currentTime = 10_000
      nowSpy.mockImplementation(() => currentTime)

      try {
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          capturedXhr = xhr
          currentTime = 10_045
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr.response = new Blob(['{"blobOk":true}'], { type: 'application/json' })
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }

        const res = await fetch('https://api.example.com/whatwg-blob')
        expect(await res.text()).toBe('{"blobOk":true}')
        expect(capturedXhr._responseTextGetterCalled).toBe(false)
        expect(FakeFileReader.instances).toHaveLength(1)

        // Advance clock by 500ms before FileReader finishes: duration must still reflect loadend (45ms).
        currentTime = 10_545
        FakeFileReader.instances[0].flushDeferred()
        await flushMacrotasks()

        expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
        expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
          name: 'https://api.example.com/whatwg-blob',
          responseStatus: 200,
          duration: 45,
          responseBody: '{"blobOk":true}',
          responseHeaders: { 'content-type': 'application/json' },
        })
      } finally {
        nowSpy.mockRestore()
      }
    })

    it('handles >1MB blobs synchronously without FileReader, omits 0-byte blobs, falls back on FileReader error/missing, rejects lossy \\uFFFD, and respects lifecycle/remote-flag changes while pending', async () => {
      globalThis.FileReader = FakeFileReader as unknown as typeof FileReader

      const client = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      const sendBlobXhr = (url: string, blob: Blob, headers = 'content-type: application/json\r\n'): void => {
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          xhr.status = 200
          xhr._responseHeaders = headers
          xhr.response = blob
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
        const xhr = new XMLHttpRequest()
        xhr.responseType = 'blob'
        xhr.open('GET', url)
        xhr.send()
      }

      // 1. >1MB blob -> synchronous too-large marker without creating FileReader, transferSize uses blob.size.
      sendBlobXhr('https://api.example.com/blob-too-large', new Blob(['x'.repeat(1_000_001)]))
      // 2. 0-byte blob -> omitted synchronously without creating FileReader.
      sendBlobXhr('https://api.example.com/blob-empty', new Blob([]))
      expect(FakeFileReader.instances).toHaveLength(0)

      // 3. Invalid UTF-8 bytes -> FileReader produces \uFFFD -> body dropped, timing + headers kept.
      sendBlobXhr('https://api.example.com/blob-invalid-utf8', new Blob([new Uint8Array([0xff, 0xfe, 0x41])]))

      // 4. FileReader onerror -> body dropped, timing + headers kept.
      FakeFileReader.mode = 'error'
      sendBlobXhr('https://api.example.com/blob-reader-error', new Blob(['{"err":1}']))

      // 5. Missing FileReader global -> body dropped, timing + headers kept.
      globalThis.FileReader = undefined as unknown as typeof FileReader
      sendBlobXhr('https://api.example.com/blob-no-reader', new Blob(['{"noReader":1}']))

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
      expect(byUrl.get('https://api.example.com/blob-too-large')).toMatchObject({
        responseBody: BODY_TOO_LARGE_MARKER,
        transferSize: 1_000_001,
      })
      expect(byUrl.get('https://api.example.com/blob-empty').responseBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/blob-invalid-utf8')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
      })
      expect(byUrl.get('https://api.example.com/blob-invalid-utf8').responseBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/blob-reader-error')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
      })
      expect(byUrl.get('https://api.example.com/blob-reader-error').responseBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/blob-no-reader')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
      })
      expect(byUrl.get('https://api.example.com/blob-no-reader').responseBody).toBeUndefined()

      // 6. Remote recordBody turned off while FileReader is pending -> body dropped, timing + headers kept.
      pluginMock.captureNetworkEvent.mockClear()
      globalThis.FileReader = FakeFileReader as unknown as typeof FileReader
      FakeFileReader.instances = []
      FakeFileReader.mode = 'deferred'
      sendBlobXhr('https://api.example.com/blob-remote-off', new Blob(['{"secret":"nope"}']))
      expect(FakeFileReader.instances).toHaveLength(1)
      pushNativeState({ ...ACTIVE_STATE, remoteRecordBody: false })
      FakeFileReader.instances[0].flushDeferred()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/blob-remote-off',
        responseHeaders: { 'content-type': 'application/json' },
      })
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].responseBody).toBeUndefined()

      // 7. Lifecycle stop while FileReader is pending -> entire record dropped.
      pluginMock.captureNetworkEvent.mockClear()
      pushNativeState(ACTIVE_STATE)
      FakeFileReader.instances = []
      sendBlobXhr('https://api.example.com/blob-stopped', new Blob(['{"stopped":true}']))
      expect(FakeFileReader.instances).toHaveLength(1)
      void client.stopSessionRecording()
      FakeFileReader.instances[0].flushDeferred()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()
    })

    it('deduplicates async pre-wrapped fetch + whatwg-fetch 1-to-1 while preserving unrelated token-refresh XHRs, concurrent identical fetches, and non-XHR expo/fetch', async () => {
      const rawWhatwgFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        return new Promise<Response>((resolve, reject) => {
          const xhr = new XMLHttpRequest()
          xhr.open(init?.method ?? 'GET', url)
          if (init?.headers && typeof init.headers === 'object') {
            for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
              xhr.setRequestHeader(k, v)
            }
          }
          xhr.addEventListener('error', () => {
            reject(new TypeError('Network request failed'))
          })
          xhr.addEventListener('load', () => {
            // RN's whatwg-fetch Response does not expose a ReadableStream `.body`.
            const text = xhr.responseText
            resolve({
              ok: xhr.status >= 200 && xhr.status < 300,
              status: xhr.status,
              headers: new Headers(),
              body: undefined,
              text: async () => text,
              json: async () => JSON.parse(text),
            } as unknown as Response)
          })
          xhr.send((init?.body as any) ?? null)
        })
      }) as typeof fetch

      const sendRefreshXhr = (): Promise<string> =>
        new Promise((resolve) => {
          const xhr = new XMLHttpRequest()
          xhr.open('POST', 'https://api.example.com/auth/refresh')
          xhr.addEventListener('loadend', () => resolve('fresh-token'))
          xhr.send('{"grant":"refresh"}')
        })

      // App installs an async fetch wrapper BEFORE PostHog patches globalThis.fetch.
      const asyncAppFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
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
        if (url.includes('/expo-direct')) {
          // Non-XHR fetch path (e.g. expo/fetch)
          await Promise.resolve()
          return new Response('{"expo":true}', { status: 200, headers: { 'content-type': 'application/json' } })
        }
        // Await across a microtask (and optionally trigger an unrelated XHR to /auth/refresh) before delegating to whatwg-fetch.
        await Promise.resolve()
        let token = 'cached-token'
        if (url.includes('/profile')) {
          token = await sendRefreshXhr()
        }
        return rawWhatwgFetch(input, {
          ...init,
          headers: {
            ...(init?.headers as Record<string, string> | undefined),
            Authorization: `Bearer ${token}`,
          },
        })
      }) as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: asyncAppFetch,
      })
      pushNativeState(ACTIVE_STATE)

      FakeXMLHttpRequest.nextResponder = ({ url, xhr }) => {
        if (url.includes('/fail-xhr')) {
          xhr.status = 0
          xhr._dispatch('error')
          xhr._dispatch('loadend')
          return
        }
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = `{"url":"${url}"}`
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }

      // (a) Single async pre-wrapped fetch -> recorded once with wrapper-added Authorization redacted.
      await fetch('https://api.example.com/single')
      // (a2) Rejected async pre-wrapped fetch whose XHR errors -> recorded once.
      await expect(fetch('https://api.example.com/fail-xhr')).rejects.toThrow('Network request failed')
      // (b) Async pre-wrapped fetch doing a token-refresh XHR to another URL -> both recorded once each.
      await fetch('https://api.example.com/profile')
      // (c) Two concurrent identical async pre-wrapped fetches -> recorded twice (once each).
      await Promise.all([fetch('https://api.example.com/same'), fetch('https://api.example.com/same')])
      // (d) Two concurrent non-XHR expo/fetch calls -> unaffected, recorded once each.
      const [expo1, expo2] = await Promise.all([
        fetch('https://api.example.com/expo-direct'),
        fetch('https://api.example.com/expo-direct'),
      ])
      await Promise.all([expo1.text(), expo2.text()])

      await flushMacrotasks()

      const calls = pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item)
      const countByUrl = (url: string): number => calls.filter((c) => c.name === url).length

      expect(countByUrl('https://api.example.com/single')).toBe(1)
      expect(calls.find((c) => c.name === 'https://api.example.com/single')?.requestHeaders).toMatchObject({
        authorization: 'redacted',
      })
      expect(countByUrl('https://api.example.com/fail-xhr')).toBe(1)
      expect(countByUrl('https://api.example.com/auth/refresh')).toBe(1)
      expect(countByUrl('https://api.example.com/profile')).toBe(1)
      expect(countByUrl('https://api.example.com/same')).toBe(2)
      expect(countByUrl('https://api.example.com/expo-direct')).toBe(2)
    })

    describe('an app fetch wrapper that sends an XMLHttpRequest for another URL', () => {
      const APP_URL = 'https://api.example.com/items'
      const SENT_URL = 'https://api.example.com/items?v=2'

      // Like React Native's fetch: the response keeps the blob of its XMLHttpRequest in `_bodyInit`, also in a clone.
      const makeResponse = (body: Blob, status = 200): Response =>
        ({
          status,
          headers: new Headers(),
          _bodyInit: body,
          text: () => body.text(),
          clone: () => makeResponse(body, status),
        }) as unknown as Response
      const reactNativeFetch = (url: string): Promise<Response> =>
        new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest()
          xhr.open('GET', url)
          xhr.responseType = 'blob'
          xhr.addEventListener('load', () => {
            const body = xhr.response
            setTimeout(() => resolve(makeResponse(body, xhr.status)), 0)
          })
          xhr.addEventListener('error', () => reject(new TypeError('Network request failed')))
          xhr.send()
        })
      const sendBlobXhr = (url: string): void => {
        const xhr = new XMLHttpRequest()
        xhr.open('GET', url)
        xhr.responseType = 'blob'
        xhr.send()
      }

      const recordedUrls = async (
        wrapper: (url: string) => Promise<Response>,
        run: () => Promise<unknown> = async () => (await fetch(APP_URL)).text(),
        sessionReplayConfig: PostHogSessionReplayConfig = { captureNetworkBodies: true },
        isSync = false
      ): Promise<string[]> => {
        const configFetch = async (): Promise<Response> =>
          new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
              hasFeatureFlags: false,
            })
          )
        await createClient({
          sessionReplayConfig,
          baseFetch: ((input: RequestInfo | URL) => {
            const respond = (): Promise<Response> =>
              String(input).includes('/config') ? configFetch() : wrapper(String(input))
            return isSync ? respond() : Promise.resolve().then(respond)
          }) as typeof fetch,
        })
        pushNativeState(ACTIVE_STATE)
        globalThis.FileReader = FakeFileReader as unknown as typeof FileReader
        FakeXMLHttpRequest.nextResponder = ({ url, xhr }) => {
          const isFailure = url.includes('/fail')
          xhr.status = isFailure ? 0 : 200
          xhr.response = isFailure ? '' : new Blob(['{"ok":true}'])
          xhr._dispatch(isFailure ? 'error' : 'load')
          xhr._dispatch('loadend')
        }
        await run()
        await flushMacrotasks()
        return pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item.name).sort()
      }

      it.each<[string, (url: string) => Promise<Response>, PostHogSessionReplayConfig?]>([
        ['with bodies', () => reactNativeFetch(SENT_URL)],
        ['with headers only', () => reactNativeFetch(SENT_URL), { captureNetworkHeaders: true }],
        ['when it returns a clone', async () => (await reactNativeFetch(SENT_URL)).clone()],
      ])('is recorded once, as the request that was sent, %s', async (_name, wrapper, config) => {
        expect(await recordedUrls(wrapper, undefined, config)).toEqual([SENT_URL])
      })

      it('is recorded once for each of two concurrent requests', async () => {
        const read = async (): Promise<string> => (await fetch(APP_URL)).text()
        const run = (): Promise<unknown> => Promise.all([read(), read()])
        expect(await recordedUrls(() => reactNativeFetch(SENT_URL), run)).toEqual([SENT_URL, SENT_URL])
      })

      it('leaves the other requests of the wrapper', async () => {
        const refreshUrl = 'https://api.example.com/refresh'
        const wrapper = async (): Promise<Response> => {
          await reactNativeFetch(refreshUrl)
          return reactNativeFetch(SENT_URL)
        }
        expect(await recordedUrls(wrapper)).toEqual([SENT_URL, refreshUrl])
      })

      it('leaves a fetch that did not use the XMLHttpRequest that ran meanwhile', async () => {
        const wrapper = async (): Promise<Response> => {
          sendBlobXhr(SENT_URL)
          return makeResponse(new Blob(['{"native":true}']))
        }
        expect(await recordedUrls(wrapper)).toEqual([APP_URL, SENT_URL])
      })

      it('leaves a later fetch that the wrapper answers with an earlier response', async () => {
        let cached: Response | undefined
        const wrapper = async (): Promise<Response> => (cached ??= await reactNativeFetch(SENT_URL)).clone()
        const run = async (): Promise<void> => {
          await (await fetch(APP_URL)).text()
          await (await fetch(APP_URL)).text()
        }
        expect(await recordedUrls(wrapper, run)).toEqual([APP_URL, SENT_URL])
      })

      it('does not read the response of an XMLHttpRequest that runs without a fetch', async () => {
        const read = vi.fn(() => new Blob(['{"ok":true}']))
        const run = async (): Promise<void> => {
          FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
            Object.defineProperty(xhr, 'response', { get: read })
            xhr.status = 200
            xhr._dispatch('loadend')
          }
          sendBlobXhr(SENT_URL)
        }
        const urls = await recordedUrls(() => reactNativeFetch(SENT_URL), run, { captureNetworkHeaders: true })
        expect(urls).toEqual([SENT_URL])
        expect(read).not.toHaveBeenCalled()
      })

      it('is still recorded twice when it fails, as nothing links the error to its XMLHttpRequest', async () => {
        const failUrl = 'https://api.example.com/fail'
        const run = (): Promise<unknown> => expect(fetch(APP_URL)).rejects.toThrow('Network request failed')
        expect(await recordedUrls(() => reactNativeFetch(failUrl), run)).toEqual([failUrl, APP_URL])
      })

      describe('before it awaits anything', () => {
        const LOG_URL = 'https://telemetry.example.com/log'
        const settle = (): Promise<unknown> =>
          fetch(APP_URL).then(
            (response) => response.text?.(),
            () => undefined
          )
        const recorded = (wrapper: () => Promise<unknown>, run: () => Promise<unknown> = settle): Promise<string[]> =>
          recordedUrls(wrapper as () => Promise<Response>, run, undefined, true)

        type Outcome = 'load' | 'error' | 'abort'
        const sendXhr = (url: string, outcome: Outcome | 'none' = 'load', status = 200, method = 'GET') => {
          FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
            const respond = (): void => {
              xhr.status = outcome === 'load' ? status : 0
              xhr.response = outcome === 'load' ? new Blob(['{"ok":true}']) : ''
              Object.assign(xhr, { responseURL: url })
              xhr._dispatch(outcome)
              xhr._dispatch('loadend')
            }
            if (outcome !== 'none') {
              setTimeout(respond, 0)
            }
          }
          const xhr = new XMLHttpRequest()
          xhr.open(method, url)
          xhr.responseType = 'blob'
          xhr.send()
          return xhr
        }
        // Settles in a later task than the XMLHttpRequest, as React Native's fetch does.
        const viaXhr = (url: string, outcome: Outcome = 'load', status = 200, method = 'GET'): Promise<Response> =>
          new Promise((resolve, reject) => {
            const xhr = sendXhr(url, outcome, status, method)
            const later = (work: () => void) => () => void setTimeout(work, 0)
            xhr.addEventListener(
              'load',
              later(() => resolve(Object.assign(makeResponse(xhr.response, xhr.status), { url: xhr.responseURL })))
            )
            xhr.addEventListener(
              'error',
              later(() => reject(new TypeError('Network request failed')))
            )
            xhr.addEventListener(
              'abort',
              later(() => reject(new DOMException('Aborted', 'AbortError')))
            )
          })
        const afterXhr = async <T>(work: () => T): Promise<T> => {
          await new Promise((resolve) => setTimeout(resolve, 0))
          return work()
        }
        const fail = (error: unknown) => (): never => {
          throw error
        }

        it.each<[string, () => Promise<unknown>]>([
          ['a response', () => afterXhr(() => new Response('{"native":true}'))],
          [
            'a response with the members of React Native, for the URL of the app',
            () => afterXhr(() => Object.assign(makeResponse(new Blob(['{}'])), { url: APP_URL })),
          ],
          [
            'a response with the members of React Native and no URL',
            () => afterXhr(() => makeResponse(new Blob(['{}']))),
          ],
          ['an error', () => afterXhr(fail(new Error('offline')))],
          ['an abort', () => afterXhr(fail(new DOMException('Aborted', 'AbortError')))],
        ])('leaves a fetch that did not use it and ends with %s', async (_name, nativeFetch) => {
          const wrapper = (): Promise<unknown> => {
            sendXhr(LOG_URL)
            return nativeFetch()
          }
          expect(await recorded(wrapper)).toEqual([APP_URL, LOG_URL])
        })

        const answer = (): Response => makeResponse(new Blob(['{}']))
        it.each<[string, Outcome | 'none', () => unknown, string[]]>([
          [
            'fails and the fetch is aborted',
            'error',
            fail(new DOMException('Aborted', 'AbortError')),
            [APP_URL, LOG_URL],
          ],
          [
            'is aborted and the fetch fails',
            'abort',
            fail(new TypeError('Network request failed')),
            [APP_URL, LOG_URL],
          ],
        ])('leaves a fetch that did not use it when it %s', async (_name, outcome, end, expected) => {
          const wrapper = (): Promise<unknown> => {
            sendXhr(LOG_URL, outcome)
            return afterXhr(end)
          }
          expect(await recorded(wrapper)).toEqual(expected)
        })

        it.each<[string, Outcome | 'none', () => unknown, string[]]>([
          ['fails', 'error', answer, [APP_URL, SENT_URL]],
          ['fails too', 'error', fail(new Error('offline')), [APP_URL, SENT_URL]],
          ['has not ended', 'none', answer, [APP_URL]],
          [
            'loads and the fetch is aborted',
            'load',
            fail(new DOMException('Aborted', 'AbortError')),
            [APP_URL, SENT_URL],
          ],
        ])(
          'leaves a fetch that did not use one with the same path when it %s',
          async (_name, outcome, end, expected) => {
            const wrapper = (): Promise<unknown> => {
              sendXhr(SENT_URL, outcome)
              return afterXhr(end)
            }
            expect(await recorded(wrapper)).toEqual(expected)
          }
        )

        it('leaves a fetch that did not use it when only the method is another one', async () => {
          const wrapper = (): Promise<unknown> => {
            sendXhr(APP_URL, 'load', 200, 'HEAD')
            return afterXhr(() => new Response('{}'))
          }
          expect(await recorded(wrapper)).toEqual([APP_URL, APP_URL])
          const methods = pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item.method)
          expect(methods.sort()).toEqual(['GET', 'HEAD'])
        })

        it('leaves a fetch when the XMLHttpRequest for its URL is opened and never sent', async () => {
          const wrapper = (): Promise<unknown> => {
            new XMLHttpRequest().open('GET', APP_URL)
            return afterXhr(() => new Response('{}'))
          }
          expect(await recorded(wrapper)).toEqual([APP_URL])
        })

        it('records headers and bodies of the fetch that did not use it, redacted', async () => {
          const wrapper = (): Promise<unknown> => {
            sendXhr(LOG_URL)
            return afterXhr(() => new Response('{"native":true}', { headers: { 'content-type': 'application/json' } }))
          }
          const run = async (): Promise<unknown> =>
            (
              await fetch(APP_URL.replace('//', '//user:secret@'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer abc' },
                body: '{"id":1}',
              })
            ).text()
          expect(await recorded(wrapper, run)).toEqual([APP_URL, LOG_URL])
          const item = pluginMock.captureNetworkEvent.mock.calls.map(([call]) => call).find((c) => c.name === APP_URL)
          expect(item).toMatchObject({
            method: 'POST',
            responseStatus: 200,
            requestBody: '{"id":1}',
            responseBody: '{"native":true}',
          })
          expect(JSON.stringify(item)).not.toMatch(/Bearer abc|secret/)
        })

        it.each<[string, () => Promise<unknown>]>([
          ['succeeds', () => viaXhr(SENT_URL)],
          ['gets an HTTP error', () => viaXhr(SENT_URL, 'load', 500)],
          ['fails', () => viaXhr(SENT_URL, 'error')],
          ['is aborted', () => viaXhr(SENT_URL, 'abort')],
          ['gets a new response from the wrapper', () => viaXhr(SENT_URL).then(() => makeResponse(new Blob(['{}'])))],
        ])('is recorded once, as the request that was sent, when it %s', async (_name, wrapper) => {
          expect(await recorded(wrapper)).toEqual([SENT_URL])
        })

        const OTHER_HOST_URL = 'https://eu.example.com/items'
        const OTHER_PATH_URL = 'https://api.example.com/v2/items'
        it.each<[string, () => Promise<unknown>, string[]]>([
          ['once when the host changes and it fails', () => viaXhr(OTHER_HOST_URL, 'error'), [OTHER_HOST_URL]],
          ['once when the path changes and it succeeds', () => viaXhr(OTHER_PATH_URL), [OTHER_PATH_URL]],
          [
            'once when the path changes and the wrapper replaces only the body',
            () => viaXhr(OTHER_PATH_URL).then(({ url }) => Object.assign(answer(), { url })),
            [OTHER_PATH_URL],
          ],
          [
            'twice when the path changes and it fails, as only the path links the error to its XMLHttpRequest',
            () => viaXhr(OTHER_PATH_URL, 'error'),
            [APP_URL, OTHER_PATH_URL],
          ],
        ])('is recorded %s', async (_name, wrapper, expected) => {
          expect(await recorded(wrapper)).toEqual(expected)
        })

        it('is recorded once when the wrapper changes only the method', async () => {
          expect(await recorded(() => viaXhr(APP_URL, 'error', 0, 'PUT'))).toEqual([APP_URL])
        })

        it('is recorded once next to the other requests of the wrapper', async () => {
          const wrapper = (): Promise<unknown> => {
            sendXhr(LOG_URL)
            return viaXhr(SENT_URL)
          }
          expect(await recorded(wrapper)).toEqual([SENT_URL, LOG_URL])
        })

        // React Native's fetch adds the parameter for the cache mode 'no-store'.
        it.each([APP_URL, `${APP_URL}?_=1700000000000`])(
          'is recorded once for %s when the wrapper gives another error',
          async (url) => {
            const wrapper = (): Promise<unknown> => {
              sendXhr(LOG_URL)
              return viaXhr(url, 'error').catch(fail(new Error('mapped')))
            }
            expect(await recorded(wrapper)).toEqual([url, LOG_URL])
          }
        )

        it.each<Outcome>(['load', 'error'])(
          'leaves the link of a concurrent fetch to its own, on %s',
          async (outcome) => {
            let calls = 0
            const wrapper = (): Promise<unknown> =>
              calls++ === 0
                ? Promise.resolve()
                    .then(() => viaXhr(APP_URL, outcome))
                    .then(() => makeResponse(new Blob(['{}'])))
                : viaXhr(SENT_URL, outcome)
            const run = (): Promise<unknown> => Promise.all([settle(), settle()])
            expect(await recorded(wrapper, run)).toEqual([APP_URL, SENT_URL])
          }
        )
      })
    })

    it('skips TextEncoder.prototype.encode when text.length exceeds 1,000,000 across XHR request, XHR text, XHR json, and non-streaming fetch', async () => {
      const largeString = 'a'.repeat(1_000_001)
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
        // Non-streaming Response mock (no `.body`) returning a >1MB text body.
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => largeString,
        } as unknown as Response
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkBodies: true },
        baseFetch: customFetch,
      })
      pushNativeState(ACTIVE_STATE)

      const encodeSpy = vi.spyOn(TextEncoder.prototype, 'encode')
      try {
        // 1. >1MB XHR string request body + >1MB XHR responseText.
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr._responseText = largeString
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
        const xhrText = new XMLHttpRequest()
        xhrText.open('POST', 'https://api.example.com/large-xhr-text')
        xhrText.setRequestHeader('Content-Type', 'text/plain')
        xhrText.send(largeString)

        // 2. >1MB XHR json response + >1MB URLSearchParams request body.
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr.response = { big: largeString }
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
        const xhrJson = new XMLHttpRequest()
        xhrJson.responseType = 'json'
        xhrJson.open('POST', 'https://api.example.com/large-xhr-json')
        const largeParams = new URLSearchParams({ payload: largeString })
        xhrJson.send(largeParams)

        // 3. >1MB non-streaming fetch text().
        const fetchRes = await fetch('https://api.example.com/large-fetch-text')
        expect((await fetchRes.text()).length).toBe(1_000_001)

        await flushMacrotasks()

        expect(encodeSpy).not.toHaveBeenCalled()
        const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
        expect(byUrl.get('https://api.example.com/large-xhr-text')).toMatchObject({
          requestBody: BODY_TOO_LARGE_MARKER,
          responseBody: BODY_TOO_LARGE_MARKER,
        })
        expect(byUrl.get('https://api.example.com/large-xhr-json')).toMatchObject({
          requestBody: BODY_TOO_LARGE_MARKER,
        })
        expect(byUrl.get('https://api.example.com/large-xhr-json')).not.toHaveProperty('responseBody')
        expect(byUrl.get('https://api.example.com/large-fetch-text')).toMatchObject({
          responseBody: BODY_TOO_LARGE_MARKER,
        })
      } finally {
        encodeSpy.mockRestore()
      }
    })

    it('falls back to non-streaming fetch wrapping when TextDecoder is absent and guards blob() when Blob is absent', async () => {
      const encoder = new TextEncoder()
      const streamingFetch = vi.fn(async (input: RequestInfo | URL) => {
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
        if (url.includes('/no-blob')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('custom-blob-body'))
              controller.close()
            },
          })
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            body: stream,
            bodyUsed: false,
            blob: async () => ({ text: async () => 'custom-blob-body' }),
          } as unknown as Response
        }
        const bodyText = 'plain-text-body'
        if (url.includes('json')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => '{"decoded":true}',
            async json(this: Response) {
              return JSON.parse(await this.text())
            },
          } as unknown as Response
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(bodyText))
            controller.close()
          },
        })
        return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkBodies: true },
        baseFetch: streamingFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 1. Delete globalThis.TextDecoder -> streaming responses fall back to non-streaming wrapper; text() & json() resolve and capture body.
      Reflect.deleteProperty(globalThis, 'TextDecoder')
      try {
        const textRes = await fetch('https://api.example.com/no-td-text')
        expect(await textRes.text()).toBe('plain-text-body')

        const jsonRes = await fetch('https://api.example.com/no-td-json')
        expect(await jsonRes.json()).toEqual({ decoded: true })
      } finally {
        globalThis.TextDecoder = originalTextDecoder
      }

      // 2. Delete globalThis.Blob while TextDecoder exists -> res.blob() delegates to target Response without ReferenceError.
      Reflect.deleteProperty(globalThis, 'Blob')
      try {
        const blobRes = await fetch('https://api.example.com/no-blob')
        const rawBlob = await blobRes.blob()
        expect(await rawBlob.text()).toBe('custom-blob-body')
      } finally {
        globalThis.Blob = originalBlob
      }

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
      expect(byUrl.get('https://api.example.com/no-td-text')?.responseBody).toBe('plain-text-body')
      expect(byUrl.get('https://api.example.com/no-td-json')?.responseBody).toBe('{"decoded":true}')
      expect(byUrl.get('https://api.example.com/no-blob')).toMatchObject({
        name: 'https://api.example.com/no-blob',
        responseStatus: 200,
      })
      expect(byUrl.get('https://api.example.com/no-blob')?.responseBody).toBeUndefined()
    })

    it('uses cached blobSize when an RN-like Blob is closed while FileReader is pending across onload and onerror paths', async () => {
      globalThis.FileReader = FakeFileReader as unknown as typeof FileReader
      FakeFileReader.mode = 'deferred'

      class ClosableRnBlob extends Blob {
        private _closed = false
        private readonly _cachedSize: number

        constructor(parts: BlobPart[], options?: BlobPropertyBag) {
          super(parts, options)
          this._cachedSize = super.size
        }

        override get size(): number {
          if (this._closed) {
            throw new Error('Blob has been closed and is no longer available')
          }
          return this._cachedSize
        }

        close(): void {
          this._closed = true
        }
      }

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      const sendBlobXhr = (url: string, blob: Blob): void => {
        FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr.response = blob
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
        const xhr = new XMLHttpRequest()
        xhr.responseType = 'blob'
        xhr.open('GET', url)
        xhr.send()
      }

      // 1. onload \uFFFD path after blob.close()
      const blobLossy = new ClosableRnBlob([new Uint8Array([0xff, 0xfe, 0x41])], { type: 'application/json' })
      sendBlobXhr('https://api.example.com/closed-blob-lossy', blobLossy)
      blobLossy.close()
      expect(() => blobLossy.size).toThrow('Blob has been closed and is no longer available')
      expect(() => FakeFileReader.instances[0].triggerLoad('\uFFFD\uFFFDa')).not.toThrow()

      // 2. onload !_canStillCopyBody path after blob.close()
      const blobRemoteOff = new ClosableRnBlob(['{"secret":"abc"}'], { type: 'application/json' })
      sendBlobXhr('https://api.example.com/closed-blob-remote-off', blobRemoteOff)
      blobRemoteOff.close()
      pushNativeState({ ...ACTIVE_STATE, remoteRecordBody: false })
      expect(() => FakeFileReader.instances[1].triggerLoad('{"secret":"abc"}')).not.toThrow()

      // 3. onerror path after blob.close()
      pushNativeState(ACTIVE_STATE)
      const blobError = new ClosableRnBlob(['{"err":"blob"}'], { type: 'application/json' })
      sendBlobXhr('https://api.example.com/closed-blob-error', blobError)
      blobError.close()
      expect(() => FakeFileReader.instances[2].triggerError()).not.toThrow()

      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(3)
      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))

      expect(byUrl.get('https://api.example.com/closed-blob-lossy')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        transferSize: 3,
      })
      expect(byUrl.get('https://api.example.com/closed-blob-lossy')?.responseBody).toBeUndefined()

      expect(byUrl.get('https://api.example.com/closed-blob-remote-off')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        transferSize: 16,
      })
      expect(byUrl.get('https://api.example.com/closed-blob-remote-off')?.responseBody).toBeUndefined()

      expect(byUrl.get('https://api.example.com/closed-blob-error')).toMatchObject({
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        transferSize: 14,
      })
      expect(byUrl.get('https://api.example.com/closed-blob-error')?.responseBody).toBeUndefined()
    })

    it('records both an expo/fetch streaming response and a concurrent independent XMLHttpRequest hitting the same method and URL', async () => {
      const encoder = new TextEncoder()
      let releaseExpoFetch!: () => void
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
        await new Promise<void>((resolve) => {
          releaseExpoFetch = resolve
        })
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('{"source":"expo"}'))
            controller.close()
          },
        })
        return new Response(stream, {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: expoFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // Start an expo/fetch request and leave it in flight so its entry sits in _inFlightFetches.
      const expoPromise = fetch('https://api.example.com/shared-endpoint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"from":"expo"}',
      })

      // Fire an unrelated XMLHttpRequest (e.g. Axios) concurrently to the exact same (method, cleanUrl).
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = '{"source":"xhr"}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhr = new XMLHttpRequest()
      xhr.open('POST', 'https://api.example.com/shared-endpoint')
      xhr.setRequestHeader('Content-Type', 'application/json')
      xhr.send('{"from":"xhr"}')

      // Complete the streaming expo/fetch request and consume its body.
      releaseExpoFetch()
      const expoRes = await expoPromise
      expect(await expoRes.text()).toBe('{"source":"expo"}')

      await flushMacrotasks()

      const records = pluginMock.captureNetworkEvent.mock.calls
        .map(([item]) => item)
        .filter((item) => item.name === 'https://api.example.com/shared-endpoint')

      expect(records).toHaveLength(2)
      const xhrRecord = records.find((r) => r.responseStatus === 200)
      const expoRecord = records.find((r) => r.responseStatus === 201)

      expect(xhrRecord).toMatchObject({
        name: 'https://api.example.com/shared-endpoint',
        method: 'POST',
        responseStatus: 200,
        requestBody: '{"from":"xhr"}',
        responseBody: '{"source":"xhr"}',
      })
      expect(expoRecord).toMatchObject({
        name: 'https://api.example.com/shared-endpoint',
        method: 'POST',
        responseStatus: 201,
        requestBody: '{"from":"expo"}',
        responseBody: '{"source":"expo"}',
      })
    })
  })

  describe('Wave 2 hardening: zero-getter dedupe, RN BlobManager/formData, lifecycle/optedOut/disable-gen gates, prototype headers, Request body, and blob charset', () => {
    it('never invokes response.body getter on Expo 54/55 FetchResponse for headers-only, mask-callback-only, or excluded binary content-types (#13)', async () => {
      let bodyGetterCalls = 0

      class EagerExpoFetchResponse {
        public readonly ok = true
        public readonly status = 200
        public readonly headers: Headers
        private _streamActivated = false
        private readonly _payload: Uint8Array

        constructor(payload: Uint8Array, contentType: string) {
          this._payload = payload
          this.headers = new Headers({ 'content-type': contentType })
        }

        get body(): ReadableStream<Uint8Array> {
          bodyGetterCalls += 1
          this._streamActivated = true
          const data = this._payload
          return new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(data)
              controller.close()
            },
          })
        }

        async json(): Promise<unknown> {
          if (this._streamActivated) {
            throw new Error('Cannot call json() after body getter activated streaming mode')
          }
          return JSON.parse(new TextDecoder().decode(this._payload))
        }

        async arrayBuffer(): Promise<ArrayBuffer> {
          if (this._streamActivated) {
            throw new Error('Cannot call arrayBuffer() after body getter activated streaming mode')
          }
          return this._payload.buffer.slice(
            this._payload.byteOffset,
            this._payload.byteOffset + this._payload.byteLength
          )
        }
      }

      const encoder = new TextEncoder()
      const makeExpoFetch = () =>
        vi.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : String(input)
          if (url.includes('/config')) {
            return new Response(
              JSON.stringify({
                capturePerformance: true,
                sessionRecording: {
                  endpoint: '/s/',
                  networkPayloadCapture: { recordHeaders: true, recordBody: true },
                },
                hasFeatureFlags: false,
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          }
          if (url.includes('/img.png')) {
            return new EagerExpoFetchResponse(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png')
          }
          return new EagerExpoFetchResponse(encoder.encode('{"ok":true}'), 'application/json')
        }) as unknown as typeof fetch

      // 1. Headers-only mode
      const client1 = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: false },
        baseFetch: makeExpoFetch(),
      })
      pushNativeState(ACTIVE_STATE)
      const res1 = await fetch('https://api.example.com/expo-headers-only')
      expect(await res1.json()).toEqual({ ok: true })
      expect(bodyGetterCalls).toBe(0)
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/expo-headers-only',
        responseHeaders: { 'content-type': 'application/json' },
      })
      await client1.shutdown()

      // 2. Mask-callback-only mode (bodies off)
      pluginMock.captureNetworkEvent.mockClear()
      pluginMock.setup.mockClear()
      const client2 = await createClient({
        sessionReplayConfig: { maskCapturedNetworkRequest: (req) => req },
        baseFetch: makeExpoFetch(),
      })
      pushNativeState(ACTIVE_STATE)
      const res2 = await fetch('https://api.example.com/expo-mask-only')
      expect(await res2.json()).toEqual({ ok: true })
      expect(bodyGetterCalls).toBe(0)
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      await client2.shutdown()

      // 3. Excluded image/png with bodies enabled
      pluginMock.captureNetworkEvent.mockClear()
      pluginMock.setup.mockClear()
      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: makeExpoFetch(),
      })
      pushNativeState(ACTIVE_STATE)
      const res3 = await fetch('https://api.example.com/img.png')
      const buf = await res3.arrayBuffer()
      expect(buf.byteLength).toBe(4)
      expect(bodyGetterCalls).toBe(0)
      await flushMacrotasks()
      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0]).toMatchObject({
        name: 'https://api.example.com/img.png',
        responseStatus: 200,
        responseHeaders: { 'content-type': 'image/png' },
      })
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].responseBody).toBeUndefined()
    })

    it('keeps bodyless 204 expo/fetch, rejected expo/fetch, and out-of-order concurrent async whatwg-fetch counts accurate (#13, #22)', async () => {
      let release204!: () => void
      let releaseReject!: () => void
      const deferredXhrResolvers: Array<() => void> = []

      const rawWhatwgFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        return new Promise<Response>((resolve, reject) => {
          const xhr = new XMLHttpRequest()
          xhr.open(init?.method ?? 'GET', url)
          xhr.addEventListener('error', () => reject(new TypeError('Network request failed')))
          xhr.addEventListener('load', () => {
            const text = xhr.responseText
            resolve({
              _bodyText: text,
              ok: true,
              status: xhr.status,
              headers: new Headers(),
              text: async () => text,
            } as unknown as Response)
          })
          xhr.send((init?.body as any) ?? null)
        })
      }) as typeof fetch

      const customFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: {
                endpoint: '/s/',
                networkPayloadCapture: { recordHeaders: true, recordBody: true },
              },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/expo-204')) {
          await new Promise<void>((resolve) => {
            release204 = resolve
          })
          return new Response(null, { status: 204 })
        }
        if (url.includes('/expo-reject')) {
          await new Promise<void>((resolve) => {
            releaseReject = resolve
          })
          throw new TypeError('Fetch failed')
        }
        // Async pre-wrapped whatwg-fetch
        await Promise.resolve()
        return rawWhatwgFetch(input, init)
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: customFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 1. Bodyless 204 expo/fetch + concurrent unrelated XHR on same (method, cleanUrl) -> 2 records.
      const expo204Promise = fetch('https://api.example.com/expo-204', { method: 'DELETE' })
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = '{"xhr":1}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhr204 = new XMLHttpRequest()
      xhr204.open('DELETE', 'https://api.example.com/expo-204')
      xhr204.send()
      release204()
      const res204 = await expo204Promise
      expect(res204.status).toBe(204)

      // 2. Rejected expo/fetch (TypeError('Fetch failed')) + concurrent unrelated 200 XHR -> 2 records.
      const expoRejectPromise = fetch('https://api.example.com/expo-reject')
      const xhrReject = new XMLHttpRequest()
      xhrReject.open('GET', 'https://api.example.com/expo-reject')
      xhrReject.send()
      releaseReject()
      await expect(expoRejectPromise).rejects.toThrow('Fetch failed')

      // 3. Two concurrent async pre-wrapped whatwg-fetch calls to same URL where call 2 settles BEFORE call 1 -> 2 records (not 3).
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        deferredXhrResolvers.push(() => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr._responseText = '{"ooo":true}'
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        })
      }
      const ooo1 = fetch('https://api.example.com/ooo-whatwg')
      const ooo2 = fetch('https://api.example.com/ooo-whatwg')
      await Promise.resolve()
      await Promise.resolve()
      expect(deferredXhrResolvers).toHaveLength(2)
      // Settle call 2 first, then call 1!
      deferredXhrResolvers[1]()
      await ooo2
      deferredXhrResolvers[0]()
      await ooo1

      await flushMacrotasks()

      const records = pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item)
      const by204 = records.filter((r) => r.name === 'https://api.example.com/expo-204')
      expect(by204).toHaveLength(2)
      expect(by204.map((r) => r.responseStatus).sort()).toEqual([200, 204])

      const byReject = records.filter((r) => r.name === 'https://api.example.com/expo-reject')
      expect(byReject).toHaveLength(2)
      expect(byReject.some((r) => r.responseStatus === 200)).toBe(true)
      expect(byReject.some((r) => r.responseStatus === undefined)).toBe(true)

      const byOoo = records.filter((r) => r.name === 'https://api.example.com/ooo-whatwg')
      expect(byOoo).toHaveLength(2)
    })

    it('deduplicates async pre-wrapped whatwg-fetch timeout rejections (TypeError: Network request timed out) to a single record (#31)', async () => {
      const rawWhatwgFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        return new Promise<Response>((resolve, reject) => {
          const xhr = new XMLHttpRequest()
          xhr.open(init?.method ?? 'GET', url)
          xhr.addEventListener('timeout', () => reject(new TypeError('Network request timed out')))
          xhr.addEventListener('error', () => reject(new TypeError('Network request failed')))
          xhr.addEventListener('load', () => {
            const text = xhr.responseText
            resolve({
              _bodyText: text,
              ok: true,
              status: xhr.status,
              headers: new Headers(),
              text: async () => text,
            } as unknown as Response)
          })
          xhr.send((init?.body as any) ?? null)
        })
      }) as typeof fetch

      const asyncPreWrappedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: {
                endpoint: '/s/',
                networkPayloadCapture: { recordHeaders: true, recordBody: true },
              },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        await Promise.resolve()
        return rawWhatwgFetch(input, init)
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: asyncPreWrappedFetch,
      })
      pushNativeState(ACTIVE_STATE)

      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 0
        xhr._dispatch('timeout')
        xhr._dispatch('loadend')
      }

      await expect(fetch('https://api.example.com/timeout-whatwg')).rejects.toThrow('Network request timed out')
      await flushMacrotasks()

      const records = pluginMock.captureNetworkEvent.mock.calls
        .map(([item]) => item)
        .filter((r) => r.name === 'https://api.example.com/timeout-whatwg')
      expect(records).toHaveLength(1)
      expect(records[0].responseStatus).toBeUndefined()
    })

    it('handles RN BlobManager rejections/stringification on streaming blob() and captures streaming + non-streaming formData() (#15, #23)', async () => {
      const originalBlob = globalThis.Blob
      const encoder = new TextEncoder()

      const makeStreamResponse = (url: string): Response => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('payload-bytes'))
            controller.close()
          },
        })
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/plain', 'content-length': '13' }),
          body: stream,
          bodyUsed: false,
          blob: async () => ({ size: 13, type: 'text/plain', text: async () => `native-blob:${url}` }),
          formData: async () => {
            if (url.includes('reject')) {
              throw new Error('formData parse failed')
            }
            return { get: (k: string) => (k === 'field' ? 'ok' : null) }
          },
        } as unknown as Response
      }

      const customFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: {
                endpoint: '/s/',
                networkPayloadCapture: { recordHeaders: true, recordBody: true },
              },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/non-streaming-formdata')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/x-www-form-urlencoded', 'content-length': '7' }),
            formData: async () => {
              if (url.includes('reject')) {
                throw new Error('non-streaming formData failed')
              }
              return { get: () => 'value' }
            },
          } as unknown as Response
        }
        return makeStreamResponse(url)
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: customFetch,
      })
      pushNativeState(ACTIVE_STATE)

      try {
        // 1. RN Blob throwing on ArrayBufferView
        class ThrowingRnBlob {
          constructor(parts?: unknown[]) {
            if (parts?.some((p) => ArrayBuffer.isView(p) || p instanceof ArrayBuffer)) {
              throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported")
            }
          }
        }
        globalThis.Blob = ThrowingRnBlob as unknown as typeof Blob
        const throwRes = await fetch('https://api.example.com/rn-blob-throw')
        const throwBlob = await throwRes.blob()
        expect(await throwBlob.text()).toBe('native-blob:https://api.example.com/rn-blob-throw')

        // 2. RN Blob stringifying Uint8Array([1, 2]) to "1,2" (size === 3) and exposing close()
        let probeClosed = false
        class StringifyingRnBlob {
          public readonly size: number
          constructor(parts?: unknown[]) {
            this.size = (parts ?? []).map(String).join('').length
          }
          close(): void {
            probeClosed = true
          }
        }
        globalThis.Blob = StringifyingRnBlob as unknown as typeof Blob
        const stringifyRes = await fetch('https://api.example.com/rn-blob-stringify')
        const stringifyBlob = await stringifyRes.blob()
        expect(await stringifyBlob.text()).toBe('native-blob:https://api.example.com/rn-blob-stringify')
        expect(probeClosed).toBe(false)
      } finally {
        globalThis.Blob = originalBlob
      }

      // 3. Streaming formData() resolve + reject
      const streamFormRes = await fetch('https://api.example.com/streaming-formdata')
      expect((await streamFormRes.formData()).get('field')).toBe('ok')
      const streamFormErr = await fetch('https://api.example.com/streaming-formdata-reject')
      await expect(streamFormErr.formData()).rejects.toThrow('formData parse failed')

      // 4. Non-streaming formData() resolve + reject
      const nonStreamFormRes = await fetch('https://api.example.com/non-streaming-formdata')
      expect((await nonStreamFormRes.formData()).get('field')).toBe('value')
      const nonStreamFormErr = await fetch('https://api.example.com/non-streaming-formdata-reject')
      await expect(nonStreamFormErr.formData()).rejects.toThrow('non-streaming formData failed')

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
      expect(byUrl.get('https://api.example.com/rn-blob-throw')).toMatchObject({
        responseStatus: 200,
        transferSize: 13,
        responseHeaders: { 'content-type': 'text/plain', 'content-length': '13' },
      })
      expect(byUrl.get('https://api.example.com/rn-blob-throw')?.responseBody).toBeUndefined()

      expect(byUrl.get('https://api.example.com/rn-blob-stringify')).toMatchObject({
        responseStatus: 200,
        transferSize: 13,
      })
      expect(byUrl.get('https://api.example.com/rn-blob-stringify')?.responseBody).toBeUndefined()

      expect(byUrl.get('https://api.example.com/streaming-formdata')).toMatchObject({
        responseStatus: 200,
        transferSize: 13,
      })
      expect(byUrl.get('https://api.example.com/streaming-formdata-reject')).toMatchObject({
        responseStatus: 200,
      })
      expect(byUrl.get('https://api.example.com/streaming-formdata-reject')?.transferSize).toBeUndefined()

      expect(byUrl.get('https://api.example.com/non-streaming-formdata')).toMatchObject({
        responseStatus: 200,
        transferSize: 7,
      })
      expect(byUrl.get('https://api.example.com/non-streaming-formdata-reject')).toMatchObject({
        responseStatus: 200,
      })
      expect(byUrl.get('https://api.example.com/non-streaming-formdata-reject')?.transferSize).toBeUndefined()
    })

    it('drops unknown-start requests when native hydrates with lifecycleGeneration > 0 (#19)', async () => {
      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      // Mirror is still 'unknown'.
      let finishXhr!: () => void
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        finishXhr = () => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr._responseText = '{"preLifecycle":true}'
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
      }
      const xhr = new XMLHttpRequest()
      xhr.open('GET', 'https://api.example.com/started-before-reset')
      xhr.send()

      // Native hydrates with lifecycleGeneration = 1 (a reset/optOut occurred before mirror hydrated).
      pushNativeState({
        ...ACTIVE_STATE,
        lifecycleGeneration: 1,
      })
      finishXhr()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()
    })

    it('drops in-flight and new requests when native pushes optedOut: true and ignores explicit start/stop while opted out (#25)', async () => {
      const client = await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      pushNativeState(ACTIVE_STATE)

      let finishInFlight!: () => void
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        finishInFlight = () => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr._responseText = '{"inFlight":true}'
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
      }
      const inFlightXhr = new XMLHttpRequest()
      inFlightXhr.open('GET', 'https://api.example.com/in-flight-optout')
      inFlightXhr.send()

      // Native reports optedOut: true even if replayActive were momentarily true.
      pushNativeState({
        ...ACTIVE_STATE,
        optedOut: true,
      })

      finishInFlight()
      await client.stopSessionRecording()
      await client.startSessionRecording()

      const resWhileOptedOut = await fetch('https://api.example.com/while-native-opted-out')
      await resWhileOptedOut.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).not.toHaveBeenCalled()

      // Once native clears optedOut, capture resumes.
      pushNativeState({
        ...ACTIVE_STATE,
        optedOut: false,
        lifecycleGeneration: 1,
      })
      const resAfterOptIn = await fetch('https://api.example.com/after-native-opt-in')
      await resAfterOptIn.text()
      await flushMacrotasks()

      expect(pluginMock.captureNetworkEvent).toHaveBeenCalledTimes(1)
      expect(pluginMock.captureNetworkEvent.mock.calls[0][0].name).toBe('https://api.example.com/after-native-opt-in')
    })

    it('handles prototype-named HTTP headers safely across fetch, XHR, and maskCapturedNetworkRequest without pollution (#24)', async () => {
      const customFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: {
                endpoint: '/s/',
                networkPayloadCapture: { recordHeaders: true, recordBody: true },
              },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return {
          ok: true,
          status: 200,
          headers: [
            ['toString', 'res-ts'],
            ['constructor', 'res-ctor'],
            ['__proto__', 'res-proto'],
          ],
          text: async () => '{"ok":true}',
        } as unknown as Response
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: {
          captureNetworkHeaders: true,
          maskCapturedNetworkRequest: (req) => {
            const extra = JSON.parse('{"__proto__":"masked-proto","constructor":"masked-ctor"}') as Record<
              string,
              string
            >
            return {
              ...req,
              requestHeaders: { ...req.requestHeaders, ...extra },
            }
          },
        },
        baseFetch: customFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 1. Fetch with prototype-named request & response headers.
      const res = await fetch('https://api.example.com/proto-fetch', {
        headers: [
          ['toString', 'req-ts'],
          ['constructor', 'req-ctor'],
          ['__proto__', 'req-proto'],
        ],
      })
      await res.text()

      // 2. XHR with prototype-named request & response headers (and empty header name).
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'toString: xhr-ts\r\nconstructor: xhr-ctor\r\n__proto__: xhr-proto\r\n'
        xhr._responseText = '{"xhr":true}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhr = new XMLHttpRequest()
      xhr.open('GET', 'https://api.example.com/proto-xhr')
      xhr.setRequestHeader('', 'ignored-empty-name')
      xhr.setRequestHeader('toString', 'xhr-req-ts')
      xhr.setRequestHeader('toString', 'xhr-req-ts-2')
      xhr.setRequestHeader('__proto__', 'xhr-req-proto')
      xhr.send()

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))

      const fetchItem = byUrl.get('https://api.example.com/proto-fetch')
      expect(Object.getPrototypeOf(fetchItem.requestHeaders)).toBe(Object.prototype)
      expect(fetchItem.requestHeaders['tostring']).toBe('req-ts')
      expect(fetchItem.requestHeaders['constructor']).toBe('masked-ctor')
      expect(Object.prototype.hasOwnProperty.call(fetchItem.requestHeaders, '__proto__')).toBe(true)
      expect(fetchItem.requestHeaders['__proto__']).toBe('masked-proto')
      expect(Object.getPrototypeOf(fetchItem.responseHeaders)).toBe(Object.prototype)
      expect(fetchItem.responseHeaders['tostring']).toBe('res-ts')
      expect(fetchItem.responseHeaders['constructor']).toBe('res-ctor')
      expect(Object.prototype.hasOwnProperty.call(fetchItem.responseHeaders, '__proto__')).toBe(true)
      expect(fetchItem.responseHeaders['__proto__']).toBe('res-proto')

      const xhrItem = byUrl.get('https://api.example.com/proto-xhr')
      expect(Object.getPrototypeOf(xhrItem.requestHeaders)).toBe(Object.prototype)
      expect(xhrItem.requestHeaders['']).toBeUndefined()
      expect(xhrItem.requestHeaders['tostring']).toBe('xhr-req-ts, xhr-req-ts-2')
      expect(xhrItem.responseHeaders['tostring']).toBe('xhr-ts')
      expect(xhrItem.responseHeaders['constructor']).toBe('xhr-ctor')
      expect(Object.prototype.hasOwnProperty.call(xhrItem.responseHeaders, '__proto__')).toBe(true)
      expect(xhrItem.responseHeaders['__proto__']).toBe('xhr-proto')
    })

    it('inspects input.body on Request and Request-like inputs without clobbering via undefined/null init.body (#28)', async () => {
      // expo/fetch sends the body of a Request that the app read before, for example to sign it.
      const READ_URL = 'https://api.example.com/rn-request-read'
      const customFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: {
                endpoint: '/s/',
                networkPayloadCapture: { recordHeaders: true, recordBody: true },
              },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (input instanceof Request) {
          // As React Native's fetch does. The first use also shows that PostHog did not disturb the Request before.
          if (input.bodyUsed && input.url !== READ_URL) {
            throw new TypeError('Already read')
          }
          await input.text()
        }
        return new Response('{"ok":true}', {
          status: 200,
          headers: { 'content-type': 'application/json', 'content-length': '11' },
        })
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: customFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 0. React Native's Request has no `body`, and Expo SDK 56 sends its _bodyInit.
      const nodeRequest = globalThis.Request
      const REUSED_URL = 'https://api.example.com/rn-request-reused'
      class ReactNativeRequest {
        method = 'POST'
        bodyUsed = false
        headers = new Headers({ 'content-type': 'application/json' })
        constructor(
          readonly url: string,
          readonly _bodyInit?: string,
          readonly _noBody?: boolean
        ) {}
        async text(): Promise<string> {
          this.bodyUsed = true
          return this._bodyInit ?? ''
        }
      }
      globalThis.Request = ReactNativeRequest as unknown as typeof Request
      try {
        for (const [url, bodyInit, noBody] of [
          ['https://api.example.com/rn-request', '{"a":1}', undefined],
          ['https://api.example.com/rn-request-without-body', '', true],
        ] as const) {
          await (await fetch(new ReactNativeRequest(url, bodyInit, noBody) as unknown as Request)).text()
        }
        const withInit = new ReactNativeRequest('https://api.example.com/rn-request-init', '{"a":1}')
        await (await fetch(withInit as unknown as Request, { body: '{"init":1}' })).text()
        const read = new ReactNativeRequest(READ_URL, '{"a":1}') as unknown as Request
        await read.text()
        await (await fetch(read)).text()
        const reused = new ReactNativeRequest(REUSED_URL, '{"a":1}') as unknown as Request
        await (await fetch(reused)).text()
        await expect(fetch(reused)).rejects.toThrow('Already read')
      } finally {
        globalThis.Request = nodeRequest
      }

      // 1. Real Request with body (ReadableStream) and no init.body -> unknown requestBodySize -> transferSize undefined.
      const realReq = new Request('https://api.example.com/real-request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"from":"Request"}',
      })
      const realRes = await fetch(realReq, { body: undefined })
      await realRes.text()

      // 2. Duck-typed Request-like object with string body and init: { body: null } -> preserves input.body!
      const duckReq = {
        url: 'https://api.example.com/duck-request',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"duck":1}',
      } as unknown as RequestInfo
      const duckRes = await fetch(duckReq, { body: null })
      await duckRes.text()

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
      expect(
        ['rn-request', 'rn-request-without-body', 'rn-request-init', 'rn-request-read'].map((path) => {
          const item = byUrl.get(`https://api.example.com/${path}`)
          return [item?.requestBody, item?.transferSize]
        })
      ).toEqual([
        ['{"a":1}', 18],
        [undefined, 11],
        ['{"init":1}', 21],
        ['{"a":1}', 18],
      ])
      // The second fetch() rejects before it sends anything.
      expect(
        pluginMock.captureNetworkEvent.mock.calls
          .filter(([item]) => item.name === REUSED_URL)
          .map(([item]) => [item.responseStatus, item.requestBody])
      ).toEqual([
        [200, '{"a":1}'],
        [undefined, undefined],
      ])
      expect(byUrl.get('https://api.example.com/real-request')).toMatchObject({
        method: 'POST',
        responseStatus: 200,
        responseBody: '{"ok":true}',
      })
      expect(byUrl.get('https://api.example.com/real-request')?.requestBody).toBeUndefined()
      expect(byUrl.get('https://api.example.com/real-request')?.transferSize).toBeUndefined()

      expect(byUrl.get('https://api.example.com/duck-request')).toMatchObject({
        method: 'POST',
        responseStatus: 200,
        requestBody: '{"duck":1}',
        responseBody: '{"ok":true}',
        transferSize: 10 + 11,
      })
    })

    it('enforces headersDisableGeneration / bodyDisableGeneration across off->on toggles and decodes XHR blob charset with single UTF-8 fallback (#29)', async () => {
      globalThis.FileReader = FakeFileReader as unknown as typeof FileReader

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
      })
      pushNativeState({
        ...ACTIVE_STATE,
        headersDisableGeneration: 0,
        bodyDisableGeneration: 0,
      })

      // Part 1: Request starts at disableGenerations (0, 0), remote toggles headers & body off->on (1, 1) mid-flight.
      let finishInFlight!: () => void
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        finishInFlight = () => {
          xhr.status = 200
          xhr._responseHeaders = 'content-type: application/json\r\n'
          xhr._responseText = '{"secret":"mid-flight"}'
          xhr._dispatch('load')
          xhr._dispatch('loadend')
        }
      }
      const xhrMid = new XMLHttpRequest()
      xhrMid.open('POST', 'https://api.example.com/disable-gen-mid')
      xhrMid.setRequestHeader('Content-Type', 'application/json')
      xhrMid.send('{"req":"mid"}')

      // Off -> on toggle while request is in flight: flags are true again, but disable generations incremented.
      pushNativeState({
        ...ACTIVE_STATE,
        headersDisableGeneration: 1,
        bodyDisableGeneration: 1,
        remoteRecordHeaders: true,
        remoteRecordBody: true,
      })
      finishInFlight()

      // Fresh request started after toggle captures headers & body and forwards start generation 1 in meta.
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: application/json\r\n'
        xhr._responseText = '{"fresh":true}'
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhrFresh = new XMLHttpRequest()
      xhrFresh.open('GET', 'https://api.example.com/disable-gen-fresh')
      xhrFresh.send()

      // Part 2: XHR blob charset handling.
      // (a) Explicit iso-8859-1 charset passed to FileReader.readAsText(blob, 'iso-8859-1').
      FakeFileReader.instances = []
      FakeFileReader.mode = 'normal'
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: text/plain; charset=iso-8859-1\r\n'
        xhr.response = new Blob([new Uint8Array([0x63, 0x61, 0x66, 0xe9])], { type: 'text/plain' })
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhrLatin1 = new XMLHttpRequest()
      xhrLatin1.responseType = 'blob'
      xhrLatin1.open('GET', 'https://api.example.com/blob-latin1')
      xhrLatin1.send()
      expect(FakeFileReader.instances[0].lastEncoding).toBe('iso-8859-1')

      // (b) Unsupported charset throws synchronously -> retries once with UTF-8.
      FakeFileReader.instances = []
      FakeFileReader.mode = 'throw-on-encoding'
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: text/plain; charset=x-bogus-throw\r\n'
        xhr.response = new Blob(['fallback-after-throw'], { type: 'text/plain' })
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhrThrowFallback = new XMLHttpRequest()
      xhrThrowFallback.responseType = 'blob'
      xhrThrowFallback.open('GET', 'https://api.example.com/blob-throw-fallback')
      xhrThrowFallback.send()
      expect(FakeFileReader.instances).toHaveLength(2)
      expect(FakeFileReader.instances[0].lastEncoding).toBe('x-bogus-throw')
      expect(FakeFileReader.instances[1].lastEncoding).toBeUndefined()

      // (c) Unsupported charset fires onerror -> retries once with UTF-8.
      FakeFileReader.instances = []
      FakeFileReader.mode = 'error-on-encoding'
      FakeXMLHttpRequest.nextResponder = ({ xhr }) => {
        xhr.status = 200
        xhr._responseHeaders = 'content-type: text/plain; charset=x-bogus-err\r\n'
        xhr.response = new Blob(['fallback-after-onerror'], { type: 'text/plain' })
        xhr._dispatch('load')
        xhr._dispatch('loadend')
      }
      const xhrErrFallback = new XMLHttpRequest()
      xhrErrFallback.responseType = 'blob'
      xhrErrFallback.open('GET', 'https://api.example.com/blob-onerror-fallback')
      xhrErrFallback.send()

      await flushMacrotasks()

      const callsByUrl = new Map(
        pluginMock.captureNetworkEvent.mock.calls.map(([item, , meta]) => [item.name, { item, meta }])
      )

      const mid = callsByUrl.get('https://api.example.com/disable-gen-mid')!
      expect(mid.item.requestHeaders).toBeUndefined()
      expect(mid.item.responseHeaders).toBeUndefined()
      expect(mid.item.requestBody).toBeUndefined()
      expect(mid.item.responseBody).toBeUndefined()
      expect(mid.meta).toMatchObject({
        startHeadersDisableGeneration: 0,
        startBodyDisableGeneration: 0,
      })

      const fresh = callsByUrl.get('https://api.example.com/disable-gen-fresh')!
      expect(fresh.item.responseBody).toBe('{"fresh":true}')
      expect(fresh.item.responseHeaders).toEqual({ 'content-type': 'application/json' })
      expect(fresh.meta).toMatchObject({
        startHeadersDisableGeneration: 1,
        startBodyDisableGeneration: 1,
      })

      expect(callsByUrl.get('https://api.example.com/blob-latin1')?.item.responseBody).toBe('café')
      expect(callsByUrl.get('https://api.example.com/blob-throw-fallback')?.item.responseBody).toBe(
        'fallback-after-throw'
      )
      expect(callsByUrl.get('https://api.example.com/blob-onerror-fallback')?.item.responseBody).toBe(
        'fallback-after-onerror'
      )
      expect(FakeFileReader.instances).toHaveLength(2)
      expect(FakeFileReader.instances[0].lastEncoding).toBe('x-bogus-err')
      expect(FakeFileReader.instances[1].lastEncoding).toBeUndefined()
    })

    it('keeps response.body lazy for EagerExpoFetchResponse blob() under RN BlobManager and formData() when captureNetworkBodies is true (#15, #23, #13)', async () => {
      const encoder = new TextEncoder()

      class EagerExpoFetchResponse {
        public readonly ok = true
        public readonly status = 200
        public readonly headers: Headers
        public bodyGetterCalls = 0
        public bodyUsed = false
        private _streamingStarted = false
        private readonly _payload: Uint8Array

        constructor(payload: Uint8Array, contentType: string) {
          this._payload = payload
          this.headers = new Headers({
            'content-type': contentType,
            'content-length': String(payload.byteLength),
          })
        }

        get body(): ReadableStream<Uint8Array> {
          this.bodyGetterCalls += 1
          this._streamingStarted = true
          const data = this._payload
          return new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(data)
              controller.close()
            },
          })
        }

        async blob(): Promise<{ size: number; type: string; text: () => Promise<string> }> {
          this.bodyUsed = true
          // Mirror Expo 54/55/56: touching `get body()` calls `startStreaming()` -> `NativeResponse.sink.finalize()`,
          // draining the native buffer so `blob()` returns a 0-byte empty Blob.
          if (this._streamingStarted) {
            return { size: 0, type: '', text: async () => '' }
          }
          const text = new TextDecoder().decode(this._payload)
          return {
            size: this._payload.byteLength,
            type: this.headers.get('content-type') ?? '',
            text: async () => text,
          }
        }

        async formData(): Promise<FormData> {
          this.bodyUsed = true
          const fd = new FormData()
          if (this._streamingStarted) {
            return fd
          }
          const params = new URLSearchParams(new TextDecoder().decode(this._payload))
          params.forEach((value, key) => {
            fd.append(key, value)
          })
          return fd
        }

        async text(): Promise<string> {
          this.bodyUsed = true
          if (this._streamingStarted) {
            return ''
          }
          return new TextDecoder().decode(this._payload)
        }
      }

      const rawResponses = new Map<string, EagerExpoFetchResponse>()
      const expoFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url.includes('/config')) {
          return new Response(
            JSON.stringify({
              capturePerformance: true,
              sessionRecording: {
                endpoint: '/s/',
                networkPayloadCapture: { recordHeaders: true, recordBody: true },
              },
              hasFeatureFlags: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/null-body-json')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            body: null,
            bodyUsed: false,
            text: async () => '{"fallback":true}',
            async json(this: Response) {
              return JSON.parse(await this.text())
            },
          } as unknown as Response
        }
        if (url.includes('/expo-form')) {
          const raw = new EagerExpoFetchResponse(
            encoder.encode('field=hello&other=world'),
            'application/x-www-form-urlencoded'
          )
          rawResponses.set(url, raw)
          return raw as unknown as Response
        }
        if (url.includes('/expo-text')) {
          const raw = new EagerExpoFetchResponse(encoder.encode('{"streamed":true}'), 'application/json')
          rawResponses.set(url, raw)
          return raw as unknown as Response
        }
        const raw = new EagerExpoFetchResponse(encoder.encode('full-blob-payload'), 'text/plain')
        rawResponses.set(url, raw)
        return raw as unknown as Response
      }) as unknown as typeof fetch

      await createClient({
        sessionReplayConfig: { captureNetworkHeaders: true, captureNetworkBodies: true },
        baseFetch: expoFetch,
      })
      pushNativeState(ACTIVE_STATE)

      // 1. RN BlobManager rejecting Uint8Array: res.blob() must NOT trigger response.body getter.
      class ReactNativeBlob {
        constructor(parts?: unknown[]) {
          if (parts?.some((p) => ArrayBuffer.isView(p) || p instanceof ArrayBuffer)) {
            throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported")
          }
        }
      }
      globalThis.Blob = ReactNativeBlob as unknown as typeof Blob
      try {
        const blobUrl = 'https://api.example.com/expo-blob'
        const blobRes = await fetch(blobUrl)
        expect(blobRes.bodyUsed).toBe(false)
        const blob = await blobRes.blob()
        expect(blob.size).toBe('full-blob-payload'.length)
        expect(await blob.text()).toBe('full-blob-payload')
        expect(blobRes.bodyUsed).toBe(true)
        expect(rawResponses.get(blobUrl)?.bodyGetterCalls).toBe(0)
      } finally {
        globalThis.Blob = originalBlob
      }

      // 2. formData() must NOT trigger response.body getter.
      const formUrl = 'https://api.example.com/expo-form'
      const formRes = await fetch(formUrl)
      expect(formRes.bodyUsed).toBe(false)
      const formData = await formRes.formData()
      expect(formData.get('field')).toBe('hello')
      expect(formData.get('other')).toBe('world')
      expect(formRes.bodyUsed).toBe(true)
      expect(rawResponses.get(formUrl)?.bodyGetterCalls).toBe(0)

      // 3. text() must NOT trigger response.body getter, and still captures the response body.
      const textUrl = 'https://api.example.com/expo-text'
      const textRes = await fetch(textUrl)
      expect(rawResponses.get(textUrl)?.bodyGetterCalls).toBe(0)
      expect(await textRes.text()).toBe('{"streamed":true}')
      expect(rawResponses.get(textUrl)?.bodyGetterCalls).toBe(0)

      // 4. Response with `'body' in response` where `body: null` falls back cleanly on json().
      const nullBodyRes = await fetch('https://api.example.com/null-body-json')
      expect(await nullBodyRes.json()).toEqual({ fallback: true })

      await flushMacrotasks()

      const byUrl = new Map(pluginMock.captureNetworkEvent.mock.calls.map(([item]) => [item.name, item]))
      expect(byUrl.get('https://api.example.com/expo-blob')).toMatchObject({
        responseStatus: 200,
        transferSize: 'full-blob-payload'.length,
        responseHeaders: {
          'content-type': 'text/plain',
          'content-length': String('full-blob-payload'.length),
        },
      })
      expect(byUrl.get('https://api.example.com/expo-blob')?.responseBody).toBeUndefined()

      expect(byUrl.get('https://api.example.com/expo-form')).toMatchObject({
        responseStatus: 200,
        transferSize: 'field=hello&other=world'.length,
      })
      expect(byUrl.get('https://api.example.com/expo-form')?.responseBody).toBeUndefined()

      expect(byUrl.get('https://api.example.com/expo-text')).toMatchObject({
        responseStatus: 200,
        responseBody: '{"streamed":true}',
      })

      expect(byUrl.get('https://api.example.com/null-body-json')).toMatchObject({
        responseStatus: 200,
        responseBody: '{"fallback":true}',
      })
    })
  })
})
