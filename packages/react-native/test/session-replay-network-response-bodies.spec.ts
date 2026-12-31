import { createRequire } from 'node:module'
import { AppState, Linking, Platform } from 'react-native'
import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHog, PostHogCustomStorage, PostHogSessionReplayConfig } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { BODY_TOO_LARGE_MARKER } from '../src/session-replay/network-payload-cleaner'
import { waitForExpect } from './test-utils'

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
  captureNetworkEvent: ReturnType<typeof vi.fn>
}

const APP_URL = 'https://api.example.com/items'
const DENIED_URL = 'https://api.mixpanel.com/track'
const DENIED_MARKER = 'api.mixpanel.com is in deny list'
const JSON_HEADERS = { 'content-type': 'application/json' }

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

const REMOTE_CONFIG = {
  capturePerformance: { network_timing: true },
  sessionRecording: { endpoint: '/s/', networkPayloadCapture: { recordHeaders: true, recordBody: true } },
  hasFeatureFlags: false,
}

const pushNativeState = (state: Partial<PostHogSessionReplayNetworkState> = {}): void => {
  for (const listener of stateListeners) {
    listener({ ...ACTIVE_STATE, ...state })
  }
}

const recorded = (): any[] => pluginMock.captureNetworkEvent.mock.calls.map(([item]) => item)
const drain = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

interface XhrAnswer {
  status?: number
  headers?: string
  responseType?: XMLHttpRequestResponseType
  response?: unknown
  responseURL?: string
}

// Like React Native's XMLHttpRequest: `response` is a getter that gives the same object each time, and abort() clears
// the response before it dispatches the events.
class FakeXMLHttpRequest {
  static instances: FakeXMLHttpRequest[] = []
  static listenedTo = new Set<string>()
  onload: (() => void) | null = null
  readyState = 0
  status = 0
  responseType: XMLHttpRequestResponseType = ''
  responseURL: string | undefined
  private _response: unknown = ''
  private _headers: string | null = null
  private _listeners: Record<string, Array<() => void>> = {}

  constructor() {
    FakeXMLHttpRequest.instances.push(this)
  }

  get response(): unknown {
    return this._response
  }

  get responseText(): string {
    if (this.responseType !== '' && this.responseType !== 'text') {
      throw new Error('InvalidStateError')
    }
    return this._response as string
  }

  open(): void {
    this.readyState = 1
  }
  setRequestHeader(): void {}
  send(): void {}
  addEventListener(event: string, listener: () => void): void {
    FakeXMLHttpRequest.listenedTo.add(event)
    ;(this._listeners[event] ??= []).push(listener)
  }
  getAllResponseHeaders(): string | null {
    return this._headers
  }

  receiveHeaders({ status = 200, headers = 'content-type: application/json\r\n', responseURL }: XhrAnswer = {}): void {
    this.status = status
    this._headers = headers
    this.responseURL = responseURL
    this.readyState = 2
    this._dispatch('readystatechange')
  }

  complete(response: unknown): void {
    this._response = response
    this._finish('load')
  }

  fail(event: 'error' | 'timeout'): void {
    this._finish(event)
  }

  abort(): void {
    const active = this.readyState !== 0 && this.readyState !== 4
    this.status = 0
    this._headers = null
    this.responseURL = undefined
    if (active) {
      this._finish('abort')
    }
  }

  private _finish(event: string): void {
    this.readyState = 4
    this._dispatch('readystatechange')
    this._dispatch(event)
    this._dispatch('loadend')
  }

  private _dispatch(event: string): void {
    for (const listener of this._listeners[event] ?? []) {
      listener()
    }
    if (event === 'load') {
      this.onload?.()
    }
  }
}

const startXhr = (
  url = APP_URL,
  responseType: XMLHttpRequestResponseType = '',
  body?: XMLHttpRequestBodyInit
): FakeXMLHttpRequest => {
  const xhr = new XMLHttpRequest()
  xhr.responseType = responseType
  xhr.open(body === undefined ? 'GET' : 'POST', url)
  xhr.send(body)
  return xhr as unknown as FakeXMLHttpRequest
}

const sendXhr = (url: string, { response = '{"ok":true}', responseType = '', ...answer }: XhrAnswer = {}): void => {
  const xhr = startXhr(url, responseType)
  xhr.receiveHeaders(answer)
  xhr.complete(response)
}

// Like expo/fetch, whose json() parses what its own text() gives.
class ExpoResponse {
  readonly ok = true
  constructor(
    private readonly _read: () => Promise<string>,
    readonly headers: Headers,
    readonly status: number
  ) {}
  async text(): Promise<string> {
    return this._read()
  }
  async json(): Promise<unknown> {
    return JSON.parse(await this.text())
  }
}
const expoResponse = (
  body: string | (() => Promise<string>),
  { headers = {}, status = 200 }: { headers?: Record<string, string>; status?: number } = {}
): Response =>
  new ExpoResponse(
    typeof body === 'string' ? async () => body : body,
    new Headers({ ...JSON_HEADERS, ...headers }),
    status
  ) as unknown as Response

class FakeFileReader {
  static instances: FakeFileReader[] = []
  static throwOnRead = false
  result: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  constructor() {
    FakeFileReader.instances.push(this)
  }
  readAsText(): void {
    if (FakeFileReader.throwOnRead) {
      throw new Error('Blob is closed')
    }
  }
  load(text = '{"blob":1}'): void {
    this.result = text
    this.onload?.()
  }
}

// Lets the first matching call inside the SDK fail, as when the runtime cannot allocate the result.
const withFailingCall = async (target: object, method: string, run: () => Promise<void>): Promise<void> => {
  const spy = vi.spyOn(target as Record<string, () => unknown>, method).mockImplementationOnce(() => {
    throw new RangeError('Array buffer allocation failed')
  })
  try {
    await run()
    expect(spy.mock.results[0]?.type).toBe('throw')
  } finally {
    spy.mockRestore()
  }
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

describe('session replay network response bodies', () => {
  const originalPlatform = Platform.OS
  const originalFetch = globalThis.fetch
  const originalXhr = globalThis.XMLHttpRequest
  const originalFileReader = globalThis.FileReader
  const originalTextDecoder = globalThis.TextDecoder
  const clients: PostHog[] = []
  let appResponse: () => Response

  const createClient = async (
    sessionReplayConfig: PostHogSessionReplayConfig = {},
    state: Partial<PostHogSessionReplayNetworkState> = {}
  ): Promise<PostHog> => {
    vi.useRealTimers()
    const cache: Record<string, string> = {
      ['.posthog-rn-test-token.json']: JSON.stringify({ version: 'v1', content: { remote_config: REMOTE_CONFIG } }),
    }
    const customStorage: PostHogCustomStorage = {
      getItem: async (key) => cache[key] ?? null,
      setItem: async (key, value) => {
        cache[key] = value
      },
    }
    pluginMock.setup.mockClear()
    const client = new PostHog('test-token', {
      host: 'https://us.i.posthog.com',
      customStorage,
      enableSessionReplay: true,
      preloadFeatureFlags: false,
      flushInterval: 0,
      captureAppLifecycleEvents: false,
      capturePushNotificationSubscriptions: false,
      capturePushNotificationOpened: false,
      errorTracking: { autocapture: false },
      sessionReplayConfig: { captureNetworkBodies: true, ...sessionReplayConfig },
    })
    clients.push(client)
    await client.ready()
    await waitForExpect(2000, () => expect(pluginMock.setup).toHaveBeenCalledTimes(1))
    pushNativeState(state)
    await new Promise((resolve) => setTimeout(resolve, 10))
    pluginMock.captureNetworkEvent.mockClear()
    vi.useFakeTimers()
    return client
  }

  beforeEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    stateListeners.clear()
    Platform.OS = 'ios'
    FakeXMLHttpRequest.instances = []
    FakeXMLHttpRequest.listenedTo.clear()
    FakeFileReader.instances = []
    FakeFileReader.throwOnRead = false
    globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest
    globalThis.FileReader = FakeFileReader as unknown as typeof FileReader
    appResponse = () => new Response('{"ok":true}', { headers: JSON_HEADERS })
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      new URL(String(input)).hostname.endsWith('.posthog.com')
        ? new Response(JSON.stringify(REMOTE_CONFIG), { headers: JSON_HEADERS })
        : appResponse()
    ) as unknown as typeof fetch
  })

  afterEach(async () => {
    // The limits are shared by all clients, so a read left running would take room from the next test.
    FakeFileReader.instances.forEach((reader) => reader.onabort?.())
    vi.useRealTimers()
    globalThis.TextDecoder = originalTextDecoder
    while (clients.length > 0) {
      await clients.pop()!.shutdown()
    }
    pluginMock.captureNetworkEvent.mockImplementation(async () => true)
    Platform.OS = originalPlatform
    globalThis.fetch = originalFetch
    globalThis.XMLHttpRequest = originalXhr
    globalThis.FileReader = originalFileReader
  })

  describe('blob reads and the queue limits', () => {
    const BLOB_BYTES = 900_000
    const READS_THAT_FIT = 17
    const sendBlob = (name: string, size = BLOB_BYTES, headers?: string): void =>
      sendXhr(`https://api.example.com/${name}`, {
        responseType: 'blob',
        response: new Blob(['b'.repeat(size)]),
        headers,
      })
    const readStarts = (name: string): boolean => {
      const before = FakeFileReader.instances.length
      sendBlob(name)
      return FakeFileReader.instances.length > before
    }
    const fillWithReads = (headers?: string): FakeFileReader[] => {
      for (let i = 0; i < 60; i++) {
        sendBlob(`blob-${i}`, BLOB_BYTES, headers)
      }
      expect(FakeFileReader.instances).toHaveLength(READS_THAT_FIT)
      return [...FakeFileReader.instances]
    }

    it('starts only the reads that fit, and still records the other requests', async () => {
      await createClient()
      fillWithReads().forEach((reader) => reader.load())
      await drain()
      expect(recorded()).toHaveLength(60)
      expect(recorded().filter((item) => item.responseBody === '{"blob":1}')).toHaveLength(READS_THAT_FIT)
      expect(recorded().filter((item) => item.transferSize === BLOB_BYTES)).toHaveLength(60 - READS_THAT_FIT)
    })

    it('counts small reads against the record limit', async () => {
      await createClient()
      for (let i = 0; i < 40; i++) {
        sendBlob(`small-${i}`, 10)
      }
      expect(FakeFileReader.instances).toHaveLength(32)
    })

    it('counts the request body that a read keeps in memory', async () => {
      await createClient()
      for (let i = 0; i < 20; i++) {
        const xhr = startXhr(`https://api.example.com/upload-${i}`, 'blob', 'r'.repeat(BLOB_BYTES))
        xhr.receiveHeaders()
        xhr.complete(new Blob(['b'.repeat(BLOB_BYTES)]))
      }
      expect(FakeFileReader.instances).toHaveLength(8)
    })

    it('shares the byte limit with bodies that native has not answered for', async () => {
      // A callback replaces the default scrubber, which is slow on this much text.
      await createClient({ maskCapturedNetworkRequest: (request) => request })
      const answers: Array<() => void> = []
      pluginMock.captureNetworkEvent.mockImplementation(
        () => new Promise((resolve) => answers.push(() => resolve(true)))
      )
      for (let i = 0; i < READS_THAT_FIT; i++) {
        sendXhr(`https://api.example.com/text-${i}`, { response: 't'.repeat(BLOB_BYTES) })
      }
      await drain()
      expect(readStarts('no-room')).toBe(false)
      answers.forEach((answer) => answer())
      await drain()
      expect(readStarts('room')).toBe(true)
    })

    it.each<[string, (reader: FakeFileReader) => void]>([
      ['loads', (reader) => reader.load()],
      ['fails', (reader) => reader.onerror?.()],
      ['is aborted', (reader) => reader.onabort?.()],
      [
        'reports twice',
        (reader) => {
          reader.load()
          reader.onerror?.()
        },
      ],
    ])('gives the room back once when a read %s', async (_name, settle) => {
      await createClient()
      const readers = fillWithReads()
      settle(readers[0])
      await drain()
      expect(readStarts('after')).toBe(true)
      expect(readStarts('one-too-many')).toBe(false)
      readers.slice(1).forEach(settle)
      await drain()
      expect(readStarts('after-all')).toBe(true)
    })

    it('keeps one place for a read that is retried without its charset', async () => {
      await createClient()
      const readers = fillWithReads('content-type: application/json; charset=x-unknown\r\n')
      readers[0].onerror?.()
      const retry = FakeFileReader.instances[READS_THAT_FIT]
      expect(readStarts('during-retry')).toBe(false)
      retry.load()
      await drain()
      expect(recorded().filter((item) => item.responseBody === '{"blob":1}')).toHaveLength(1)
      expect(readStarts('after')).toBe(true)
      expect(readStarts('one-too-many')).toBe(false)
    })

    it('gives the room back when the read cannot start', async () => {
      await createClient()
      FakeFileReader.throwOnRead = true
      for (let i = 0; i < 40; i++) {
        sendBlob(`blob-${i}`)
        await drain()
      }
      expect(recorded().map((item) => item.transferSize)).toEqual(Array(40).fill(BLOB_BYTES))
      FakeFileReader.throwOnRead = false
      expect(readStarts('after')).toBe(true)
    })

    it('gives the room back when a read never reports', async () => {
      await createClient()
      fillWithReads()
      vi.advanceTimersByTime(9_999)
      expect(readStarts('before')).toBe(false)
      vi.advanceTimersByTime(1)
      expect(readStarts('after')).toBe(true)
    })

    it.each<[string, (client: PostHog) => Promise<unknown>]>([
      [
        'replay stops',
        async () => {
          pushNativeState({ replayActive: false })
          pushNativeState({ replayActivationGeneration: 2 })
        },
      ],
      [
        'the client is replaced',
        async (client) => {
          vi.useRealTimers()
          await client.shutdown()
          await createClient()
        },
      ],
    ])('keeps the place of running reads when %s, and gives it back when they end', async (_name, restart) => {
      const readers = await createClient().then(async (client) => {
        const running = fillWithReads()
        await restart(client)
        return running
      })
      expect(readStarts('while-running')).toBe(false)
      await drain()
      pluginMock.captureNetworkEvent.mockClear()
      readers.forEach((reader) => reader.load())
      await drain()
      expect(recorded()).toHaveLength(0)
      expect(readStarts('after')).toBe(true)
    })
  })

  describe('host deny list after a redirect', () => {
    const redirectedResponse = (descriptor: PropertyDescriptor): Response =>
      Object.defineProperty(expoResponse('{"res":1}'), 'url', descriptor)

    it.each<[string, () => Promise<unknown>]>([
      [
        'fetch',
        async () => {
          appResponse = () => redirectedResponse({ value: DENIED_URL })
          return (await fetch(APP_URL)).json()
        },
      ],
      ['XMLHttpRequest', async () => sendXhr(APP_URL, { responseURL: DENIED_URL })],
    ])('records no body from a denied final host with %s', async (_name, send) => {
      await createClient()
      await send()
      await drain()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0]).toMatchObject({ name: APP_URL, responseBody: DENIED_MARKER })
    })

    it.each<[string, () => Promise<unknown>]>([
      [
        'fetch',
        async () => {
          appResponse = () => redirectedResponse({ value: APP_URL })
          return (await fetch(DENIED_URL)).json()
        },
      ],
      ['XMLHttpRequest', async () => sendXhr(DENIED_URL, { responseURL: APP_URL })],
    ])('still checks the original host with %s', async (_name, send) => {
      await createClient()
      await send()
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual([DENIED_MARKER])
    })

    it.each<[string, PropertyDescriptor]>([
      ['empty', { value: '' }],
      ['missing', { value: undefined }],
      ['relative', { value: '/items' }],
      [
        'throwing',
        {
          get: () => {
            throw new Error('not implemented')
          },
        },
      ],
    ])('keeps the body when the final URL is %s', async (_name, descriptor) => {
      await createClient()
      appResponse = () => redirectedResponse(descriptor)
      expect(await (await fetch(APP_URL)).json()).toEqual({ res: 1 })
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['{"res":1}'])
    })
  })

  describe('JSON bodies', () => {
    // 19 digits, more than a JavaScript number can hold.
    const CARD_JSON = '{"pan":4479667352342682672}'
    const PRETTY_JSON = '{\n  "a": 1\n}'

    // The last value tells if json() reads the text with text(), which is the only way that capture can see it.
    const responses: Array<[string, (text: string, headers?: Record<string, string>) => Response, boolean]> = [
      ['an expo/fetch response', (text, headers) => expoResponse(text, { headers }), true],
      ['a Response', (text, headers) => new Response(text, { headers: { ...JSON_HEADERS, ...headers } }), false],
      [
        'a runtime without TextDecoder',
        (text, headers) => {
          Reflect.deleteProperty(globalThis, 'TextDecoder')
          return new Response(text, { headers: { ...JSON_HEADERS, ...headers } })
        },
        false,
      ],
      [
        'a response whose body is not a stream',
        (text, headers) =>
          Object.defineProperty(new Response(text, { headers: { ...JSON_HEADERS, ...headers } }), 'body', {
            value: null,
          }),
        false,
      ],
    ]

    describe.each(responses)('json() on %s', (_name, respond, readsText) => {
      const readJson = async (text: string, headers?: Record<string, string>): Promise<unknown> => {
        appResponse = () => respond(text, headers)
        return (await fetch(APP_URL)).json()
      }

      it('records the received text, or only the size from Content-Length', async () => {
        await createClient()
        expect(await readJson(PRETTY_JSON)).toEqual({ a: 1 })
        await readJson(PRETTY_JSON, { 'content-length': String(PRETTY_JSON.length) })
        await drain()
        expect(recorded().map((item) => [item.responseBody, item.transferSize])).toEqual(
          readsText
            ? [
                [PRETTY_JSON, PRETTY_JSON.length],
                [PRETTY_JSON, PRETTY_JSON.length],
              ]
            : [
                [undefined, undefined],
                [undefined, PRETTY_JSON.length],
              ]
        )
      })

      it('does not record a card number that the parsed value rounds', async () => {
        await createClient()
        await readJson(CARD_JSON)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(JSON.stringify(recorded()[0])).not.toMatch(/44796673/)
      })

      it('gives the app its value without any other parsing or serializing', async () => {
        await createClient()
        const text = JSON.stringify(Object.fromEntries(Array.from({ length: 100_000 }, (_unused, i) => [`k${i}`, i])))
        appResponse = () => respond(text)
        const response = await fetch(APP_URL)
        const stringify = vi.spyOn(JSON, 'stringify')
        const parse = vi.spyOn(JSON, 'parse')
        try {
          const value = (await response.json()) as Record<string, number>
          expect(value.k99999).toBe(99_999)
          expect(stringify).not.toHaveBeenCalled()
          expect(parse.mock.calls.length).toBeLessThanOrEqual(1)
        } finally {
          stringify.mockRestore()
          parse.mockRestore()
        }
      })

      it('records no large body', async () => {
        await createClient()
        const big = 'a'.repeat(1_000_001)
        expect(await readJson(JSON.stringify({ big }))).toEqual({ big })
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual([readsText ? BODY_TOO_LARGE_MARKER : undefined])
      })

      it('rejects with a SyntaxError for text that is not JSON', async () => {
        await createClient()
        await expect(readJson('plain words')).rejects.toBeInstanceOf(SyntaxError)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0].responseBody).toBe(readsText ? 'plain words' : undefined)
      })

      it('reads as if it was not captured once body capture is off', async () => {
        await createClient()
        const received = respond('{"a":1}')
        appResponse = () => received
        const response = await fetch(APP_URL)
        pushNativeState({ remoteRecordBody: false })
        const platform = Object.getPrototypeOf(received) as Response
        const text = vi.spyOn(platform, 'text')
        const json = vi.spyOn(platform, 'json')
        try {
          expect(await response.json()).toEqual({ a: 1 })
          expect(json).toHaveBeenCalledTimes(1)
          expect(text).toHaveBeenCalledTimes(readsText ? 1 : 0)
        } finally {
          text.mockRestore()
          json.mockRestore()
        }
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0].responseBody).toBeUndefined()
      })
    })

    describe('a json() that rejects', () => {
      const PAGE = '<html>Bad gateway</html>'
      const PAGE_INIT = { status: 502, headers: { 'content-type': 'text/html', 'content-length': String(PAGE.length) } }

      it.each<[string, () => Response, string | undefined]>([
        ['a Response', () => new Response(PAGE, PAGE_INIT), undefined],
        ['expo/fetch', () => expoResponse(PAGE, PAGE_INIT), PAGE],
      ])('keeps what is known of a whole body that is not JSON, for %s', async (_name, respond, recordedBody) => {
        await createClient()
        appResponse = respond
        await expect((await fetch(APP_URL)).json()).rejects.toBeInstanceOf(SyntaxError)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0]).toMatchObject({ responseStatus: 502, transferSize: PAGE.length })
        expect(recorded()[0].responseBody).toBe(recordedBody)
      })

      it('leaves the body to the original when it is the one of a clone', async () => {
        await createClient()
        appResponse = () => new Response(PAGE, PAGE_INIT)
        const response = await fetch(APP_URL)
        await expect(response.clone().json()).rejects.toBeInstanceOf(SyntaxError)
        await drain()
        expect(recorded()).toHaveLength(0)
        expect(await response.text()).toBe(PAGE)
        await drain()
        expect(recorded().map((item) => [item.responseBody, item.transferSize])).toEqual([[PAGE, PAGE.length]])
      })

      it('keeps the size when the app then cancels the original', async () => {
        await createClient()
        appResponse = () => new Response(PAGE, PAGE_INIT)
        const response = await fetch(APP_URL)
        await expect(response.clone().json()).rejects.toBeInstanceOf(SyntaxError)
        await response.body!.cancel()
        await drain()
        expect(recorded().map((item) => [item.responseBody, item.transferSize])).toEqual([[undefined, PAGE.length]])
      })

      const failWith = (error: Error) => async (): Promise<string> => {
        throw error
      }
      it.each<[string, () => Response]>([
        [
          'a stream that breaks off',
          () => {
            let isFirst = true
            const stream = new ReadableStream<Uint8Array>({
              pull(controller) {
                if (isFirst) {
                  isFirst = false
                  controller.enqueue(new TextEncoder().encode('<html>'))
                } else {
                  controller.error(new TypeError('Connection lost'))
                }
              },
            })
            return new Response(stream, PAGE_INIT)
          },
        ],
        ['a transport error', () => expoResponse(failWith(new TypeError('Network request failed')), PAGE_INIT)],
        ['an abort', () => expoResponse(failWith(new DOMException('Aborted', 'AbortError')), PAGE_INIT)],
        ['a body that was already used', () => expoResponse(failWith(new TypeError('Body already used')), PAGE_INIT)],
        [
          'a parse error of a json() that the app replaced',
          () =>
            Object.assign(new Response(PAGE, PAGE_INIT), {
              json: async () => JSON.parse('not the body'),
            }),
        ],
      ])('has no size after %s', async (_name, respond) => {
        await createClient()
        appResponse = respond
        await expect((await fetch(APP_URL)).json()).rejects.toThrow()
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0].responseStatus).toBe(502)
        expect(recorded()[0]).not.toHaveProperty('transferSize')
        expect(recorded()[0]).not.toHaveProperty('responseBody')
      })
    })

    // A response object of the app's fetch library, with its own json().
    const customResponse = (json: () => Promise<unknown>): Response =>
      ({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), text: async () => '{"raw":1}', json }) as any

    it('gives the app the value of a custom json()', async () => {
      await createClient()
      appResponse = () => customResponse(async () => ({ custom: 1 }))
      expect(await (await fetch(APP_URL)).json()).toEqual({ custom: 1 })
      await drain()
      expect(recorded()).toHaveLength(1)
    })

    it('does not serialize a value once the record is finished', async () => {
      await createClient()
      appResponse = () => {
        const response = customResponse(async () => ({ late: 1 }))
        return Object.assign(response, { clone: () => response })
      }
      const response = await fetch(APP_URL)
      const clone = response.clone()
      await response.text()
      const stringify = vi.spyOn(JSON, 'stringify')
      try {
        expect(await clone.json()).toEqual({ late: 1 })
        expect(stringify).not.toHaveBeenCalled()
      } finally {
        stringify.mockRestore()
      }
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['{"raw":1}'])
    })

    const parsedReads: Array<[string, (value: unknown) => Promise<unknown>]> = [
      [
        'a custom json()',
        async (value) => {
          appResponse = () => customResponse(async () => value)
          return (await fetch(APP_URL)).json()
        },
      ],
      [
        "XMLHttpRequest with responseType 'json'",
        async (value) => sendXhr(APP_URL, { responseType: 'json', response: value }),
      ],
    ]

    describe.each(parsedReads)('%s', (_name, read) => {
      it('records the request without a body, and does not look at the parsed value', async () => {
        await createClient()
        const look = vi.fn(() => 'looked at')
        await read(Object.defineProperty({ toJSON: look }, 'member', { enumerable: true, get: look }))
        expect(look).not.toHaveBeenCalled()
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0].responseStatus).toBe(200)
        expect(recorded()[0]).not.toHaveProperty('responseBody')
      })
    })

    it('keeps a body of exactly the size limit', async () => {
      await createClient({ maskCapturedNetworkRequest: (request) => request })
      const text = JSON.stringify('x'.repeat(999_998))
      appResponse = () => expoResponse(text)
      await (await fetch(APP_URL)).json()
      await drain()
      expect(recorded()[0].responseBody === text).toBe(true)
    })

    it.each(['readystatechange', 'load'])(
      "does not record what a %s handler decrypted in a responseType 'json' value",
      async (event) => {
        await createClient()
        const xhr = startXhr(APP_URL, 'json')
        xhr.receiveHeaders()
        xhr.addEventListener(event, () => {
          if (xhr.readyState === 4) {
            ;(xhr.response as { note: string }).note = 'decrypted'
          }
        })
        xhr.complete({ note: 'cipher' })
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(JSON.stringify(recorded()[0])).not.toContain('decrypted')
      }
    )

    it.each<[string, '' | 'text' | 'blob', string, string, unknown, string | undefined]>([
      ['no', '', 'readystatechange', 'responseText', 'decrypted', undefined],
      ['no', 'text', 'load', 'responseText', 'decrypted', undefined],
      ['no', 'blob', 'load', 'response', new Blob(['decrypted'], { type: 'text/plain' }), undefined],
      ['the received', '', 'load', 'note', 'decrypted', 'received'],
    ])(
      "records %s body when responseType is '%s' and a %s handler sets its own %s",
      async (_name, responseType, event, member, value, responseBody) => {
        await createClient()
        const xhr = startXhr(APP_URL, responseType)
        xhr.receiveHeaders({ headers: 'content-type: text/plain\r\ncontent-length: 8\r\n' })
        xhr.addEventListener(event, () => {
          if (xhr.readyState === 4) {
            Object.defineProperty(xhr, member, { value, configurable: true })
          }
        })
        xhr.complete(responseType === 'blob' ? new Blob(['received'], { type: 'text/plain' }) : 'received')
        await drain()
        expect(recorded().map((item) => [item.responseStatus, item.responseBody, item.transferSize])).toEqual([
          [200, responseBody, 8],
        ])
      }
    )

    describe('a member that app code replaced', () => {
      type Member = 'responseText' | 'response'
      const RECEIVED = 'received'
      const DECRYPTED = 'readable'
      const HEADERS = 'content-type: text/plain\r\ncontent-length: 8\r\n'
      const bufferOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer
      const platformMember = (member: Member): PropertyDescriptor =>
        Object.getOwnPropertyDescriptor(FakeXMLHttpRequest.prototype, member)!

      const types: Array<[XMLHttpRequestResponseType, Member, (text: string) => unknown]> = [
        ['', 'responseText', (text) => text],
        ['text', 'responseText', (text) => text],
        ['blob', 'response', (text) => new Blob([text], { type: 'text/plain' })],
        ['arraybuffer', 'response', bufferOf],
      ]

      // Decrypts what the platform gives. A buffer is decrypted in place.
      const decrypting = (member: Member, make: (text: string) => unknown = bufferOf): PropertyDescriptor => {
        const { get } = platformMember(member)
        return {
          configurable: true,
          get() {
            const received: unknown = get!.call(this)
            if (!(received instanceof ArrayBuffer)) {
              return received ? make(DECRYPTED) : received
            }
            new Uint8Array(received).set(new TextEncoder().encode(DECRYPTED))
            return received
          },
        }
      }

      const withPrototypeMember = async (member: Member, replaced: PropertyDescriptor, run: () => unknown) => {
        const original = platformMember(member)
        Object.defineProperty(FakeXMLHttpRequest.prototype, member, replaced)
        try {
          await run()
        } finally {
          Object.defineProperty(FakeXMLHttpRequest.prototype, member, original)
        }
      }

      const useSubclass = (member?: Member, descriptor?: PropertyDescriptor): void => {
        class SecureXhr extends FakeXMLHttpRequest {}
        if (member) {
          Object.defineProperty(SecureXhr.prototype, member, descriptor!)
        }
        globalThis.XMLHttpRequest = SecureXhr as unknown as typeof XMLHttpRequest
      }

      const asText = async (value: unknown): Promise<unknown> =>
        value instanceof Blob ? value.text() : value instanceof ArrayBuffer ? new TextDecoder().decode(value) : value

      const expectRecorded = async (responseBody: string | undefined): Promise<void> => {
        FakeFileReader.instances.forEach((reader) => reader.load(responseBody ?? DECRYPTED))
        await drain()
        expect(recorded().map((item) => [item.responseStatus, item.responseBody, item.transferSize])).toEqual([
          [200, responseBody, 8],
        ])
      }

      const expectNoBody = async (xhr: FakeXMLHttpRequest, member: Member, response: unknown): Promise<void> => {
        const seen: unknown[] = []
        xhr.addEventListener('load', () => seen.push(xhr[member]))
        xhr.receiveHeaders({ headers: HEADERS })
        xhr.complete(response)
        seen.push(xhr[member])
        expect(await Promise.all(seen.map(asText))).toEqual([DECRYPTED, DECRYPTED])
        await expectRecorded(undefined)
      }

      describe.each(types)("with responseType '%s'", (responseType, member, make) => {
        it('is not recorded from a subclass', async () => {
          await createClient()
          useSubclass(member, decrypting(member, make))
          await expectNoBody(startXhr(APP_URL, responseType), member, make(RECEIVED))
        })

        it('is not recorded from a subclass that was the global before the SDK started', async () => {
          useSubclass(member, decrypting(member, make))
          await createClient()
          await expectNoBody(startXhr(APP_URL, responseType), member, make(RECEIVED))
        })

        it('is not recorded from a getter that was put on the prototype later', async () => {
          await createClient()
          await withPrototypeMember(member, decrypting(member, make), () =>
            expectNoBody(startXhr(APP_URL, responseType), member, make(RECEIVED))
          )
        })

        it('is recorded from a subclass that replaces nothing', async () => {
          await createClient()
          useSubclass()
          const xhr = startXhr(APP_URL, responseType)
          xhr.receiveHeaders({ headers: HEADERS })
          xhr.complete(make(RECEIVED))
          await expectRecorded(RECEIVED)
        })
      })

      it.each([
        ['before', true],
        ['after', false],
      ])("is not recorded from an 'arraybuffer' response set on the request %s send()", async (_name, isBefore) => {
        await createClient()
        const xhr = new XMLHttpRequest() as unknown as FakeXMLHttpRequest & XMLHttpRequest
        const replace = (): unknown => Object.defineProperty(xhr, 'response', decrypting('response'))
        xhr.responseType = 'arraybuffer'
        xhr.open('GET', APP_URL)
        if (isBefore) {
          replace()
        }
        xhr.send()
        if (!isBefore) {
          replace()
        }
        await expectNoBody(xhr, 'response', bufferOf(RECEIVED))
      })

      it("keeps an 'arraybuffer' body that was read before the app replaced the member", async () => {
        await createClient()
        const xhr = startXhr(APP_URL, 'arraybuffer')
        xhr.addEventListener('load', () => {
          void xhr.response
          Object.defineProperty(xhr, 'response', decrypting('response'))
          void xhr.response
        })
        xhr.receiveHeaders({ headers: HEADERS })
        xhr.complete(bufferOf(RECEIVED))
        await expectRecorded(RECEIVED)
      })

      it("is not recorded from an 'arraybuffer' that the app read while the prototype getter was replaced", async () => {
        await createClient()
        const xhr = startXhr(APP_URL, 'arraybuffer')
        let seen: unknown
        xhr.addEventListener('load', () => {
          void withPrototypeMember('response', decrypting('response'), () => (seen = xhr.response))
        })
        // The original getter is back at 'loadend', but the buffer stays decrypted.
        xhr.receiveHeaders({ headers: HEADERS })
        xhr.complete(bufferOf(RECEIVED))
        expect(await asText(seen)).toBe(DECRYPTED)
        await expectRecorded(undefined)
      })

      it("does not watch an 'arraybuffer' request of a subclass that replaces the member", async () => {
        await createClient()
        useSubclass('response', decrypting('response'))
        const xhr = startXhr(APP_URL, 'arraybuffer')
        expect(Object.getOwnPropertyDescriptor(xhr, 'response')).toBeUndefined()
      })

      it("does not run an 'arraybuffer' getter that was put on the prototype after send()", async () => {
        await createClient()
        const xhr = startXhr(APP_URL, 'arraybuffer')
        const get = vi.fn(() => bufferOf(DECRYPTED))
        await withPrototypeMember('response', { configurable: true, get }, () => {
          xhr.receiveHeaders({ headers: HEADERS })
          xhr.complete(bufferOf(RECEIVED))
        })
        expect(get).not.toHaveBeenCalled()
        await expectRecorded(undefined)
      })

      it('is never what a Proxy around the request decrypted', async () => {
        await createClient()
        globalThis.XMLHttpRequest = function () {
          return new Proxy(new FakeXMLHttpRequest(), {
            get: (target, prop) => (prop === 'responseText' ? DECRYPTED : Reflect.get(target, prop, target)),
          })
        } as unknown as typeof XMLHttpRequest
        const xhr = startXhr()
        expect(xhr.responseText).toBe(DECRYPTED)
        xhr.receiveHeaders({ headers: HEADERS })
        xhr.complete(RECEIVED)
        await expectRecorded(RECEIVED)
      })
    })

    it("records no body for a responseType 'json' that was not JSON", async () => {
      await createClient()
      sendXhr(APP_URL, { responseType: 'json', response: null })
      await drain()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0].responseBody).toBeUndefined()
    })

    it.each([
      ['takes the size from Content-Length', 'content-length: 120\r\n', 120],
      ['leaves the size unknown without Content-Length', '', undefined],
    ])("%s for responseType 'json'", async (_name, header, transferSize) => {
      await createClient()
      sendXhr(APP_URL, {
        responseType: 'json',
        response: { a: 1 },
        headers: `content-type: application/json\r\n${header}`,
      })
      await drain()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0].transferSize).toBe(transferSize)
    })
  })

  describe('what the app gets from a captured response', () => {
    const BODY = '{"a":1}'

    // Like expo/fetch: a class of its own, whose body getter switches the native response into streaming.
    class ExpoLikeResponse {
      static calls: string[] = []
      readonly ok = true
      readonly status = 200
      readonly headers = new Headers(JSON_HEADERS)
      bodyUsed = false
      constructor(private readonly _text: string) {}
      get body(): ReadableStream<Uint8Array> {
        ExpoLikeResponse.calls.push('body')
        return new Response(this._text).body!
      }
      async text(): Promise<string> {
        ExpoLikeResponse.calls.push('text')
        this.bodyUsed = true
        return this._text
      }
      async json(): Promise<unknown> {
        return JSON.parse(await this.text())
      }
      async arrayBuffer(): Promise<ArrayBuffer> {
        ExpoLikeResponse.calls.push('arrayBuffer')
        this.bodyUsed = true
        return new TextEncoder().encode(this._text).buffer
      }
      async bytes(): Promise<Uint8Array> {
        return new Uint8Array(await this.arrayBuffer())
      }
      clone(): ExpoLikeResponse {
        return new ExpoLikeResponse(this._text)
      }
    }
    // A response class with no body property.
    class BodylessResponse {
      readonly ok = true
      readonly status = 200
      readonly headers = new Headers(JSON_HEADERS)
      constructor(private readonly _text: string) {}
      async text(): Promise<string> {
        return this._text
      }
      async json(): Promise<unknown> {
        return JSON.parse(await this.text())
      }
      async arrayBuffer(): Promise<ArrayBuffer> {
        return new TextEncoder().encode(this._text).buffer
      }
      clone(): BodylessResponse {
        return new BodylessResponse(this._text)
      }
    }

    const kinds: Array<[string, (text?: string) => any]> = [
      ['a Response', (text = BODY) => new Response(text, { headers: JSON_HEADERS })],
      [
        'a Response whose body is null',
        (text = BODY) =>
          Object.defineProperty(new Response(text, { headers: JSON_HEADERS }), 'body', {
            value: null,
            configurable: true,
          }),
      ],
      ['an expo/fetch response', (text = BODY) => new ExpoLikeResponse(text)],
      ['a response without body', (text = BODY) => new BodylessResponse(text)],
    ]

    const settle = async (run: () => unknown): Promise<unknown> => {
      try {
        const value = await run()
        return value instanceof ArrayBuffer ? new TextDecoder().decode(value) : value
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`
      }
    }

    // Runs the same code on a plain response and on a captured one.
    const expectSame = async (
      make: () => any,
      use: (response: any) => Promise<unknown>
    ): Promise<{ seen: unknown; records: any[] }> => {
      const expected = await use(make())
      appResponse = make
      const seen = await use(await fetch(APP_URL))
      expect(seen).toEqual(expected)
      await drain()
      return { seen, records: recorded() }
    }

    beforeEach(() => {
      ExpoLikeResponse.calls = []
    })

    // The json() of a Response does not use text(), so capture gets no text from it.
    const recordedFrom = (method: string, response: unknown, body: string): string | undefined =>
      method === 'json' && response instanceof Response ? undefined : body

    describe.each(kinds)('%s', (_kind, make) => {
      const overrideMethod = (response: any, method: string): any => {
        const original = response[method].bind(response)
        response[method] = async () => ({ wrapped: await settle(original) })
        return response
      }

      it.each(['text', 'json', 'arrayBuffer'])('keeps a %s() that the app replaced on the response', async (method) => {
        await createClient()
        const { seen, records } = await expectSame(make, async (response) =>
          settle(() => overrideMethod(response, method)[method]())
        )
        expect(seen).toHaveProperty('wrapped')
        expect(records.map((item) => item.responseBody)).toEqual([recordedFrom(method, make(), BODY)])
      })

      it.each(['text', 'json', 'arrayBuffer'])('keeps a %s() that an inner fetch wrapper replaced', async (method) => {
        await createClient()
        const { seen, records } = await expectSame(
          () => overrideMethod(make(), method),
          async (response) => settle(() => response[method]())
        )
        expect(seen).toHaveProperty('wrapped')
        expect(records).toHaveLength(1)
      })

      it('keeps a clone() that the app replaced', async () => {
        await createClient()
        const { records } = await expectSame(make, async (response) => {
          let clones = 0
          const clone = response.clone.bind(response)
          response.clone = () => {
            clones++
            return clone()
          }
          return [await response.clone().text(), await response.text(), clones]
        })
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it('has the same constructor', async () => {
        await createClient()
        await expectSame(make, async (response) => {
          const constructors = [response.constructor, response.clone().constructor]
          await response.text()
          return constructors
        })
      })

      it('copies the bytes before the app can change them', async () => {
        await createClient()
        const { records } = await expectSame(make, async (response) => {
          new Uint8Array(await response.arrayBuffer()).fill(0)
          return 'changed'
        })
        expect(records).toMatchObject([{ responseBody: BODY, transferSize: BODY.length }])
      })

      it('leaves a large body to the runtime and records the marker', async () => {
        await createClient()
        for (const method of ['text', 'json', 'arrayBuffer']) {
          pluginMock.captureNetworkEvent.mockClear()
          ExpoLikeResponse.calls = []
          const text = JSON.stringify('x'.repeat(2_000_000))
          appResponse = () => make(text)
          const value = await ((await fetch(APP_URL)) as any)[method]()
          expect(value.length ?? value.byteLength).toBeGreaterThanOrEqual(2_000_000)
          expect(ExpoLikeResponse.calls).not.toContain('body')
          await drain()
          expect(recorded().map((item) => item.responseBody)).toEqual([
            recordedFrom(method, make(), BODY_TOO_LARGE_MARKER),
          ])
        }
      })
    })

    it.each<[string, () => { json(): Promise<unknown> }, () => any, string | undefined]>([
      ['Response', () => Response.prototype, kinds[0][1], undefined],
      ['Response, with a null body', () => Response.prototype, kinds[1][1], undefined],
      ['the expo/fetch class', () => ExpoLikeResponse.prototype, kinds[2][1], BODY],
    ])('keeps a json() that the app replaced on the prototype of %s', async (_name, getProto, make, recordedBody) => {
      await createClient()
      const proto = getProto()
      const platformJson = proto.json
      proto.json = async function () {
        return { patched: await platformJson.call(this) }
      }
      try {
        const { seen, records } = await expectSame(make, async (response) => response.json())
        expect(seen).toEqual({ patched: { a: 1 } })
        expect(records.map((item) => item.responseBody)).toEqual([recordedBody])
      } finally {
        proto.json = platformJson
      }
    })

    describe('json() that reads its own text()', () => {
      const literal = (members: object): any => ({
        ok: true,
        status: 200,
        headers: new Headers(JSON_HEADERS),
        async json(this: Response) {
          return JSON.parse(await this.text())
        },
        ...members,
      })

      it.each<[string, () => any, string | undefined]>([
        ['a class method', () => new ExpoLikeResponse(BODY), BODY],
        ['an own method', () => literal({ text: async () => BODY }), BODY],
        ['a method that gives a string', () => literal({ text: () => BODY }), BODY],
        [
          'an own method that cannot be configured',
          () => Object.defineProperty(literal({}), 'text', { value: async () => BODY }),
          undefined,
        ],
        ['a frozen response', () => Object.freeze(new BodylessResponse(BODY)), undefined],
      ])('leaves the response as it was for %s', async (_name, make, recordedBody) => {
        await createClient()
        const raw = make()
        appResponse = () => raw
        const before = Object.getOwnPropertyDescriptor(raw, 'text')
        const reading = (await fetch(APP_URL)).json()
        expect(Object.getOwnPropertyDescriptor(raw, 'text')).toEqual(before)
        expect(await reading).toEqual({ a: 1 })
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual([recordedBody])
      })

      it('does not record a text() that the app put there after it took json()', async () => {
        await createClient()
        const { records } = await expectSame(
          () => new ExpoLikeResponse(BODY),
          async (response) => {
            const { json } = response
            response.text = async () => '{"secret":"plain"}'
            return json.call(response)
          }
        )
        expect(records).toHaveLength(1)
        expect(records[0]).not.toHaveProperty('responseBody')
      })

      it('keeps a text() that json() itself puts on the response', async () => {
        await createClient()
        const cached = async (): Promise<string> => 'cached'
        const { seen } = await expectSame(
          () =>
            literal({
              text: async () => BODY,
              async json(this: any) {
                const text = this.text()
                this.text = cached
                return JSON.parse(await text)
              },
            }),
          async (response) => [await response.json(), await response.text()]
        )
        expect(seen).toEqual([{ a: 1 }, 'cached'])
      })

      it('gives the app the error of a text() that throws at once', async () => {
        await createClient()
        const { seen, records } = await expectSame(
          () =>
            literal({
              text: () => {
                throw new TypeError('Locked')
              },
            }),
          async (response) => settle(() => response.json())
        )
        expect(seen).toBe('TypeError: Locked')
        expect(records).toHaveLength(1)
        expect(records[0]).not.toHaveProperty('responseBody')
      })
    })

    it('gives the app methods that it made read-only', async () => {
      await createClient()
      const json = async (): Promise<unknown> => ({ fixed: 1 })
      const { records } = await expectSame(
        () => Object.freeze(Object.assign(new Response(BODY, { headers: JSON_HEADERS }), { json })),
        async (response) => [response.json, await response.json()]
      )
      expect(records).toHaveLength(1)
      expect(records[0].responseStatus).toBe(200)
      expect(records[0]).not.toHaveProperty('responseBody')
    })

    it('records a request that the app reads through a read-only clone()', async () => {
      await createClient()
      const { records } = await expectSame(
        () => {
          const response = new Response(BODY, { headers: JSON_HEADERS })
          return Object.defineProperty(response, 'clone', { value: Response.prototype.clone.bind(response) })
        },
        async (response) => response.clone().text()
      )
      expect(records).toHaveLength(1)
      expect(records[0]).not.toHaveProperty('responseBody')
    })

    const readText = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
      const reader = stream.getReader()
      let text = ''
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        text += new TextDecoder().decode(next.value)
      }
      return text
    }
    const streamOf = (text: string): ReadableStream<Uint8Array> => new Response(text).body!
    const upperCase = (): TransformStream<Uint8Array, Uint8Array> =>
      new TransformStream({
        transform: (chunk, controller) =>
          controller.enqueue(new TextEncoder().encode(new TextDecoder().decode(chunk).toUpperCase())),
      })

    describe('a body defined on the response', () => {
      it.each<[string, () => any]>([
        [
          'a Response with a read-only body',
          () =>
            Object.defineProperty(new Response(BODY, { headers: JSON_HEADERS }), 'body', { value: streamOf('own') }),
        ],
        [
          'a frozen response object',
          () => Object.freeze({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), body: streamOf('own') }),
        ],
      ])('is the same for the app on %s', async (_name, make) => {
        await createClient()
        const { seen, records } = await expectSame(make, async (response) => [
          response.body === response.body,
          await readText(response.body),
        ])
        expect(seen).toEqual([true, 'own'])
        expect(records).toHaveLength(1)
        expect(records[0].responseStatus).toBe(200)
        expect(records[0]).not.toHaveProperty('responseBody')
      })

      it('does not end the record when it is read-only and not a stream', async () => {
        await createClient()
        const { records } = await expectSame(
          () => Object.defineProperty(new Response(BODY, { headers: JSON_HEADERS }), 'body', { value: null }),
          async (response) => [response.body, await response.text()]
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it.each([
        ['configurable', true],
        ['read-only', false],
      ])('by the app from the stream it read before is used when %s', async (_name, configurable) => {
        await createClient()
        const { seen, records } = await expectSame(
          () => new Response(BODY, { headers: JSON_HEADERS }),
          async (response) => {
            const value = response.body.pipeThrough(upperCase())
            Object.defineProperty(response, 'body', { value, configurable })
            return [response.body === value, await readText(response.body)]
          }
        )
        expect(seen).toEqual([true, BODY.toUpperCase()])
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it.each<[string, (response: any) => Promise<unknown>]>([
        ['before it reads', async (response) => void response.body],
        [
          'after it let go of a reader',
          async (response) => {
            const reader = response.body.getReader()
            await reader.read()
            reader.releaseLock()
          },
        ],
      ])('is still readable when the app freezes the response %s', async (_name, start) => {
        await createClient()
        const { records } = await expectSame(
          () => ({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), body: streamOf('own') }),
          async (response) => {
            await start(response)
            Object.freeze(response)
            return [response.body.locked, await readText(response.body)]
          }
        )
        expect(records).toHaveLength(1)
        expect(records[0]).not.toHaveProperty('responseBody')
      })

      it('is recorded when the app freezes the response while it reads', async () => {
        await createClient()
        const { records } = await expectSame(
          () => ({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), body: streamOf(BODY) }),
          async (response) => {
            const reader = response.body.getReader()
            const { value } = await reader.read()
            Object.freeze(response)
            return [new TextDecoder().decode(value), response.body.locked, (await reader.read()).done]
          }
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it('by the app is still used after clone()', async () => {
        await createClient()
        const { records } = await expectSame(
          () => new Response(BODY, { headers: JSON_HEADERS }),
          async (response) => {
            void response.body
            Object.defineProperty(response, 'body', { value: streamOf('own'), configurable: true })
            const clone = response.clone()
            return [await readText(response.body), await clone.text(), await response.text()]
          }
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it('by a clone() that gives the response a new stream is still copied', async () => {
        await createClient()
        const { records } = await expectSame(
          () => ({
            ok: true,
            status: 200,
            headers: new Headers(JSON_HEADERS),
            body: streamOf(BODY),
            clone() {
              const [own, other] = this.body.tee()
              this.body = own
              return { ...this, body: other }
            },
          }),
          async (response) => {
            void response.body
            response.clone()
            return readText(response.body)
          }
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it('by the app from a clone leaves the bytes that the clone received', async () => {
        await createClient()
        const { records } = await expectSame(
          () => new Response(BODY, { headers: JSON_HEADERS }),
          async (response) => {
            const value = response.clone().body.pipeThrough(upperCase())
            Object.defineProperty(response, 'body', { value, configurable: true })
            return readText(response.body)
          }
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })

      it('by an inner fetch wrapper is not recorded, as it may not be what the network sent', async () => {
        await createClient()
        const { seen, records } = await expectSame(
          () => {
            const response = new Response(BODY, { headers: { ...JSON_HEADERS, 'content-length': '100' } })
            const value = response.body!.pipeThrough(upperCase())
            return Object.defineProperty(response, 'body', { value, configurable: true })
          },
          async (response) => readText(response.body)
        )
        expect(seen).toBe(BODY.toUpperCase())
        expect(records).toHaveLength(1)
        expect(records[0]).not.toHaveProperty('responseBody')
        expect(records[0].transferSize).toBe(100)
      })

      describe('or given by its class or a Proxy', () => {
        const UPPER = BODY.toUpperCase()
        const respond = (): Response => new Response(BODY, { headers: JSON_HEADERS })
        const proxyOf = (response: object, getStream: (target: any) => unknown): object =>
          new Proxy(response, {
            get: (target, prop) => (prop === 'body' ? getStream(target) : Reflect.get(target, prop, target)),
          })
        const decryptBody = (target: any): unknown => target.body.pipeThrough(upperCase())

        class DecryptingResponse extends Response {
          get body(): any {
            return super.body!.pipeThrough(upperCase())
          }
        }
        class DecryptingExpoResponse extends ExpoLikeResponse {
          get body(): any {
            return super.body.pipeThrough(upperCase())
          }
        }
        class PassThroughResponse extends Response {
          get body(): any {
            return super.body
          }
        }
        class FrozenResponse {
          readonly status = 200
          readonly headers = new Headers(JSON_HEADERS)
          get body(): any {
            return streamOf(BODY)
          }
        }
        Object.freeze(FrozenResponse.prototype)
        class CachingResponse {
          readonly status = 200
          readonly headers = new Headers(JSON_HEADERS)
          get body(): any {
            const value = streamOf(BODY)
            Object.defineProperty(this, 'body', { value, configurable: true })
            return value
          }
        }
        class DecryptingFrozenResponse extends FrozenResponse {
          get body(): any {
            return super.body.pipeThrough(upperCase())
          }
        }

        const readOnce = async (make: () => any): Promise<{ seen: unknown; records: any[] }> => {
          const result = await expectSame(
            () => {
              const response = make()
              response.headers.set('content-length', '100')
              return response
            },
            async (response) => readText(response.body)
          )
          expect(result.records).toHaveLength(1)
          return result
        }

        it.each<[string, () => any]>([
          ['a subclass of Response', () => new DecryptingResponse(BODY, { headers: JSON_HEADERS })],
          ['a subclass of an expo/fetch response', () => new DecryptingExpoResponse(BODY)],
          ['a subclass of a class that is frozen', () => new DecryptingFrozenResponse()],
        ])('is not recorded from %s', async (_name, make) => {
          await createClient()
          const { seen, records } = await readOnce(make)
          expect(seen).toBe(UPPER)
          expect(records[0]).not.toHaveProperty('responseBody')
          expect(records[0].transferSize).toBe(100)
        })

        it.each<[string, () => any]>([
          ['a Proxy of a Response', () => proxyOf(respond(), decryptBody)],
          ['a Proxy that gives the stream of another Response', () => proxyOf(respond(), () => streamOf(UPPER))],
          ['a Proxy of an expo/fetch response', () => proxyOf(new ExpoLikeResponse(BODY), decryptBody)],
        ])('is recorded as the app reads it from %s, which capture cannot tell apart', async (_name, make) => {
          await createClient()
          const { seen, records } = await readOnce(make)
          expect(seen).toBe(UPPER)
          expect(records[0].responseBody).toBe(UPPER)
        })

        it('is not recorded from a subclass of Response that gives the received stream', async () => {
          await createClient()
          const { seen, records } = await readOnce(() => new PassThroughResponse(BODY, { headers: JSON_HEADERS }))
          expect(seen).toBe(BODY)
          expect(records[0]).not.toHaveProperty('responseBody')
          expect(records[0].transferSize).toBe(100)
        })

        it.each([
          ['body', (response: Response) => readText(response.body!)],
          ['text', (response: Response) => response.text()],
        ] as const)('is not recorded from a %s that was put on Response later', async (member, read) => {
          await createClient()
          const original = Object.getOwnPropertyDescriptor(Response.prototype, member)!
          Object.defineProperty(Response.prototype, member, {
            configurable: true,
            ...(member === 'text'
              ? { value: async () => UPPER }
              : {
                  get() {
                    return original.get!.call(this).pipeThrough(upperCase())
                  },
                }),
          })
          try {
            appResponse = respond
            expect(await read(await fetch(APP_URL))).toBe(UPPER)
            await drain()
          } finally {
            Object.defineProperty(Response.prototype, member, original)
          }
          expect(recorded().map((item) => [item.responseStatus, item.responseBody])).toEqual([[200, undefined]])
        })

        it.each<[string, PropertyDescriptor, (response: Response) => Promise<string>]>([
          [
            'body',
            {
              get() {
                return streamOf(UPPER)
              },
            },
            (response) => readText(response.body!),
          ],
          ['text', { value: async () => UPPER }, (response) => response.text()],
        ])(
          'is recorded as the app reads it from a %s that was put on another response class, which is not detected',
          async (member, replacement, read) => {
            await createClient()
            const original = Object.getOwnPropertyDescriptor(ExpoLikeResponse.prototype, member)!
            Object.defineProperty(ExpoLikeResponse.prototype, member, { configurable: true, ...replacement })
            try {
              appResponse = () => new ExpoLikeResponse(BODY) as unknown as Response
              expect(await read(await fetch(APP_URL))).toBe(UPPER)
              await drain()
            } finally {
              Object.defineProperty(ExpoLikeResponse.prototype, member, original)
            }
            expect(recorded().map((item) => item.responseBody)).toEqual([UPPER])
          }
        )

        it('is not recorded from a subclass of a Response class without a body', async () => {
          await createClient()
          const platformResponse = globalThis.Response
          class DecryptingBodylessResponse extends BodylessResponse {
            get body(): unknown {
              return stream
            }
          }
          const stream = streamOf(UPPER)
          appResponse = () => new DecryptingBodylessResponse(BODY) as unknown as Response
          globalThis.Response = BodylessResponse as unknown as typeof Response
          try {
            expect(await readText((await fetch(APP_URL)).body!)).toBe(UPPER)
          } finally {
            globalThis.Response = platformResponse
          }
          await drain()
          expect(recorded().map((item) => item.responseBody)).toEqual([undefined])
        })

        it.each<[string, () => any]>([
          ['a Proxy of a Response', () => proxyOf(respond(), (target) => target.body)],
          ['a Proxy of an expo/fetch response', () => proxyOf(new ExpoLikeResponse(BODY), (target) => target.body)],
          ['an expo/fetch response', () => new ExpoLikeResponse(BODY)],
          ['a class that is frozen', () => new FrozenResponse()],
          ['a class that keeps it on the response', () => new CachingResponse()],
        ])('is recorded from %s that gives the received stream', async (_name, make) => {
          await createClient()
          const { records } = await readOnce(make)
          expect(records[0].responseBody).toBe(BODY)
        })

        it.each<[string, () => any]>([
          ['an expo/fetch response', () => new ExpoLikeResponse(BODY)],
          ['a subclass of it', () => new DecryptingExpoResponse(BODY)],
          ['a Proxy of it', () => proxyOf(new ExpoLikeResponse(BODY), decryptBody)],
        ])('is read once from %s, and only when the app reads it', async (_name, make) => {
          await createClient()
          const original = Object.getOwnPropertyDescriptor(ExpoLikeResponse.prototype, 'body')
          const made = make()
          const ownKeys = Reflect.ownKeys(made)
          appResponse = () => made
          const response = await fetch(APP_URL)
          expect(ExpoLikeResponse.calls).toEqual([])
          void response.body
          expect(ExpoLikeResponse.calls).toEqual(['body'])
          expect(Object.getOwnPropertyDescriptor(ExpoLikeResponse.prototype, 'body')).toEqual(original)
          expect(Reflect.ownKeys(made)).toEqual(ownKeys)
        })

        it.each<[string, any]>([
          ['Response', Response],
          ['an expo/fetch response', ExpoLikeResponse],
        ])('passes on the error of a getter in a subclass of %s', async (_name, PlatformResponse) => {
          await createClient()
          const original = Object.getOwnPropertyDescriptor(PlatformResponse.prototype, 'body')
          const error = new Error('No key')
          class ThrowingResponse extends PlatformResponse {
            get body(): unknown {
              void super.body
              throw error
            }
          }
          const made = new ThrowingResponse(BODY, { headers: JSON_HEADERS }) as unknown as Response
          const ownKeys = Reflect.ownKeys(made)
          appResponse = () => made
          const response = await fetch(APP_URL)
          expect(await settle(() => response.body)).toBe('Error: No key')
          expect(Object.getOwnPropertyDescriptor(PlatformResponse.prototype, 'body')).toEqual(original)
          expect(Reflect.ownKeys(made)).toEqual(ownKeys)
          expect(await response.text()).toBe(BODY)
          await drain()
          expect(recorded().map((item) => item.responseBody)).toEqual([BODY])
        })
      })

      it('by an inner fetch wrapper does not mix with the bytes of a clone', async () => {
        await createClient()
        const { records } = await expectSame(
          () =>
            Object.defineProperty(new Response(BODY, { headers: JSON_HEADERS }), 'body', {
              value: streamOf('own'),
              configurable: true,
            }),
          async (response) => {
            const clone = response.clone()
            await response.body.getReader().read()
            return readText(clone.body)
          }
        )
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
      })
    })

    const withMethod: Array<[string, (method: string, read: () => Promise<unknown>) => any]> = [
      [
        'its own method',
        (method, read) => Object.assign(new Response(BODY, { headers: JSON_HEADERS }), { [method]: read }),
      ],
      [
        'a Proxy',
        (method, read) =>
          new Proxy(new Response(BODY, { headers: JSON_HEADERS }), {
            get: (target, prop) => (prop === method ? read : Reflect.get(target, prop, target)),
          }),
      ],
      [
        'a Proxy of an expo/fetch response',
        (method, read) =>
          new Proxy(new ExpoLikeResponse(BODY), {
            get: (target, prop) => (prop === method ? read : Reflect.get(target, prop, target)),
          }),
      ],
      [
        'a subclass of Response',
        (method, read) => {
          class DecryptingResponse extends Response {}
          Object.defineProperty(DecryptingResponse.prototype, method, { value: read })
          return new DecryptingResponse(BODY, { headers: JSON_HEADERS })
        },
      ],
    ]
    const decryptedReads = withMethod.flatMap(([shape, make]) =>
      (
        [
          ['text', 'plain'],
          ['json', { secret: 'plain' }],
          ['arrayBuffer', new TextEncoder().encode('plain').buffer],
          ['blob', new Blob(['plain'])],
        ] as const
      )
        // The expo/fetch class here has no blob().
        .filter(([method]) => method !== 'blob' || !shape.includes('expo'))
        .map(([method, plain]) => [method, shape, () => make(method, async () => plain)] as const)
    )

    it.each([
      ['json', 'text', async () => '{"secret":"plain"}'],
      ['bytes', 'arrayBuffer', async () => new TextEncoder().encode('plain').buffer],
    ])('does not record a %s() that is built on a replaced %s()', async (method, replaced, read) => {
      await createClient()
      const { records } = await expectSame(
        () => Object.assign(new ExpoLikeResponse(BODY), { [replaced]: read }),
        async (response) => response[method]()
      )
      expect(records).toHaveLength(1)
      expect(records[0]).not.toHaveProperty('responseBody')
    })

    it('runs a read when another read method of the response throws as it is looked up', async () => {
      await createClient()
      const { records } = await expectSame(
        () =>
          Object.defineProperty(new Response(BODY, { headers: JSON_HEADERS }), 'formData', {
            get: () => {
              throw new Error('Not supported')
            },
          }),
        async (response) => response.text()
      )
      expect(records).toHaveLength(1)
      expect(records[0]).not.toHaveProperty('responseBody')
    })

    it.each(decryptedReads)(
      'does not record what a %s() of an inner fetch wrapper decrypted with %s',
      async (method, _shape, make) => {
        await createClient()
        const { records } = await expectSame(make, async (response) => response[method]())
        expect(FakeFileReader.instances).toHaveLength(0)
        expect(records).toHaveLength(1)
        expect(records[0]).not.toHaveProperty('responseBody')
        expect(records[0]).not.toHaveProperty('transferSize')
      }
    )

    it.each<[string, (response: any, reader: ReadableStreamDefaultReader<Uint8Array>) => unknown, unknown]>([
      [
        'reads it to the end',
        async (_response, reader) => {
          let text = ''
          for (let next = await reader.read(); !next.done; next = await reader.read()) {
            text += new TextDecoder().decode(next.value)
          }
          return text
        },
        BODY,
      ],
      ['cancels it', async (_response, reader) => reader.cancel(), undefined],
      [
        'releases it and calls the original',
        async (response, reader) => {
          reader.releaseLock()
          return response.original()
        },
        BODY,
      ],
      ['calls the original while it holds it', async (response) => settle(() => response.original()), undefined],
    ])('runs a text() that the app replaced and that uses its reader: %s', async (_name, text, recordedBody) => {
      await createClient()
      const { records } = await expectSame(
        () => new Response(BODY, { headers: JSON_HEADERS }),
        async (response) => {
          const reader = response.body.getReader()
          const original = response.text.bind(response)
          response.text = () => text({ original }, reader)
          await Promise.resolve()
          return settle(() => response.text())
        }
      )
      expect(records.map((item) => item.responseBody)).toEqual([recordedBody])
    })

    it('records a response object without a prototype', async () => {
      await createClient()
      const { records } = await expectSame(
        () =>
          Object.assign(Object.create(null), {
            ok: true,
            status: 200,
            headers: new Headers(JSON_HEADERS),
            text: async () => BODY,
          }),
        async (response) => response.text()
      )
      expect(records.map((item) => item.responseBody)).toEqual([BODY])
    })

    it('calls bytes() of the response and copies its result', async () => {
      await createClient()
      const { records } = await expectSame(
        () => new ExpoLikeResponse(BODY),
        async (response) => {
          ;(await response.bytes()).fill(0)
          return 'changed'
        }
      )
      expect(ExpoLikeResponse.calls).not.toContain('body')
      expect(records.map((item) => item.responseBody)).toEqual([BODY])
    })

    it.each<[string, (response: Response) => Promise<unknown>]>([
      [
        'after each step of a stream read',
        async (response) => {
          const seen = [response.bodyUsed]
          const reader = response.body!.getReader()
          seen.push(response.bodyUsed)
          const first = await reader.read()
          seen.push(response.bodyUsed, first.done)
          await reader.read()
          return [...seen, response.bodyUsed]
        },
      ],
      [
        'after text()',
        async (response) => {
          const reading = response.text()
          const during = response.bodyUsed
          await reading
          return [during, response.bodyUsed]
        },
      ],
      [
        'after a cancel',
        async (response) => {
          await response.body!.cancel()
          return response.bodyUsed
        },
      ],
      [
        'of a second read',
        async (response) => [await settle(() => response.text()), await settle(() => response.text())],
      ],
      [
        'of text() while the app holds a reader, and after it lets go',
        async (response) => {
          const reader = response.body!.getReader()
          const locked = await settle(() => response.text())
          reader.releaseLock()
          return [locked, await settle(() => response.text())]
        },
      ],
      [
        'of text() after a partial stream read',
        async (response) => {
          const reader = response.body!.getReader()
          await reader.read()
          reader.releaseLock()
          return settle(() => response.text())
        },
      ],
      [
        'of the stream after clone() was refused under a lock',
        async (response) => {
          const reader = response.body!.getReader()
          const refused = await settle(() => response.clone())
          const { value } = await reader.read()
          return [refused, new TextDecoder().decode(value)]
        },
      ],
      [
        'of a stream that the app took before it cloned',
        async (response) => {
          void response.body
          const clone = response.clone()
          return [await readText(response.body!), await readText(clone.body!)]
        },
      ],
      [
        'of json() on the original once the clone was read as a stream',
        async (response) => {
          const reader = response.clone().body!.getReader()
          while (!(await reader.read()).done) {
            // Read to the end.
          }
          return response.json()
        },
      ],
    ])('shows the same state and errors %s', async (_name, use) => {
      await createClient()
      const { records } = await expectSame(() => new Response(BODY, { headers: JSON_HEADERS }), use)
      expect(records.length).toBeLessThanOrEqual(1)
    })

    it.each([
      ['strings and objects', ['a', '', { b: 1 }, null, 0]],
      ['strings', ['{"a"', ':1}']],
      ['bytes, then a string', [new TextEncoder().encode('{"a"'), ':1}']],
      ['empty byte chunks', [new Uint8Array(0), new TextEncoder().encode(BODY)]],
    ])('passes on a stream of %s unchanged', async (_name, chunks) => {
      await createClient()
      const { seen, records } = await expectSame(
        () => ({
          ok: true,
          status: 200,
          headers: new Headers(JSON_HEADERS),
          body: new ReadableStream({
            start(controller) {
              chunks.forEach((chunk) => controller.enqueue(chunk))
              controller.close()
            },
          }),
        }),
        async (response) => {
          const reader = response.body.getReader()
          const read: unknown[] = []
          for (let next = await reader.read(); !next.done; next = await reader.read()) {
            read.push(next.value)
          }
          return read
        }
      )
      expect(seen).toEqual(chunks)
      expect(records).toHaveLength(1)
      const isBytes = chunks.every((chunk) => chunk instanceof Uint8Array)
      expect(records[0].responseBody).toBe(isBytes ? BODY : undefined)
      expect(records[0].transferSize).toBe(isBytes ? BODY.length : undefined)
    })

    it('records the text of a blob() result', async () => {
      await createClient()
      const response = new Response(BODY, { headers: JSON_HEADERS })
      appResponse = () => response
      const blob = await (await fetch(APP_URL)).blob()
      expect(await blob.text()).toBe(BODY)
      vi.advanceTimersByTime(250)
      expect(FakeFileReader.instances).toHaveLength(1)
      FakeFileReader.instances[0].load(BODY)
      await drain()
      expect(recorded()).toMatchObject([{ responseBody: BODY, transferSize: BODY.length, duration: 0 }])
    })

    it('counts blob() reads against the read limit', async () => {
      await createClient()
      for (let i = 0; i < 40; i++) {
        await (await fetch(`https://api.example.com/blob-${i}`)).blob()
      }
      expect(FakeFileReader.instances).toHaveLength(32)
      FakeFileReader.instances.forEach((reader) => reader.load())
      await drain()
      expect(recorded()).toHaveLength(40)
    })
  })

  describe('a full queue', () => {
    const fillPayloadSlots = (): void => {
      for (let i = 0; i < 32; i++) {
        sendXhr(`https://api.example.com/fill-${i}`)
      }
    }

    it('records a json() text only while it fits next to the others', async () => {
      await createClient({ maskCapturedNetworkRequest: (request) => request })
      for (let i = 0; i < 16; i++) {
        sendXhr(`https://api.example.com/fill-${i}`, { response: 't'.repeat(999_000) })
      }
      const read = async (value: unknown): Promise<void> => {
        appResponse = () => expoResponse(JSON.stringify(value))
        expect(await (await fetch(APP_URL)).json()).toEqual(value)
      }
      await read({ large: 'a'.repeat(900_000) })
      const upload = startXhr(APP_URL, '', 'r'.repeat(15_000))
      upload.receiveHeaders()
      upload.complete('a'.repeat(2_000))
      await read({ fits: 'a'.repeat(15_000) })
      await drain()
      expect(recorded()).toHaveLength(17)
      expect(recorded()[16].responseBody).toHaveLength(15_011)
    })

    it.each<[string, () => Promise<unknown>]>([
      ['XMLHttpRequest', async () => sendXhr(APP_URL)],
      ['fetch', async () => (await fetch(APP_URL)).text()],
      [
        'json() of expo/fetch',
        async () => {
          appResponse = () => expoResponse('{"ok":true}')
          return (await fetch(APP_URL)).json()
        },
      ],
    ])('does not measure text it cannot keep, for %s', async (_name, read) => {
      await createClient()
      fillPayloadSlots()
      // Bytes, because some Node versions encode a string body when the app reads it.
      const response = new Response(new TextEncoder().encode('{"ok":true}'), { headers: JSON_HEADERS })
      appResponse = () => response
      const encode = vi.spyOn(TextEncoder.prototype, 'encode')
      const includes = vi.spyOn(String.prototype, 'includes')
      try {
        await read()
        expect(encode).not.toHaveBeenCalled()
        expect(includes).not.toHaveBeenCalledWith('\uFFFD')
      } finally {
        encode.mockRestore()
        includes.mockRestore()
      }
    })

    const sendBlobs = (count: number, size: number, body?: string): void => {
      for (let i = 0; i < count; i++) {
        const xhr = startXhr(`https://api.example.com/blob-${i}`, 'blob', body)
        xhr.receiveHeaders()
        xhr.complete(new Blob(['b'.repeat(size)]))
      }
    }

    it.each([
      ['all read places are taken', 40, 10, '{"req":1}', 32, 40],
      ['the reads hold most of the bytes', 20, 900_000, 'r'.repeat(900_000), 8, 9],
    ])(
      'keeps the timing of requests with a body of their own while %s',
      async (_name, count, size, body, reads, withRequestBody) => {
        await createClient()
        sendBlobs(count, size, body)
        expect(FakeFileReader.instances).toHaveLength(reads)
        await drain()
        FakeFileReader.instances.forEach((reader) => reader.load())
        await drain()
        expect(recorded()).toHaveLength(count)
        expect(recorded().filter((item) => item.responseBody !== undefined)).toHaveLength(reads)
        expect(recorded().filter((item) => item.requestBody !== undefined)).toHaveLength(withRequestBody)
      }
    )

    it('drops a blob request once 32 finished requests with headers wait', async () => {
      await createClient({ captureNetworkHeaders: true })
      fillPayloadSlots()
      sendBlobs(1, 10)
      expect(FakeFileReader.instances).toHaveLength(0)
      await drain()
      expect(recorded()).toHaveLength(32)
    })

    it('keeps the requests that finish while all blob reads are taken, with headers', async () => {
      await createClient({ captureNetworkHeaders: true })
      for (let i = 0; i < 40; i++) {
        sendXhr(`https://api.example.com/blob-${i}`, { responseType: 'blob', response: new Blob(['{"b":1}']) })
      }
      await drain()
      expect(recorded()).toHaveLength(8)
      FakeFileReader.instances.forEach((reader) => reader.load())
      await drain()
      expect(recorded()).toHaveLength(40)
      expect(recorded().filter((item) => item.responseBody !== undefined)).toHaveLength(32)
      expect(recorded().every((item) => item.responseHeaders !== undefined)).toBe(true)
    })

    describe('that costs a request one of its bodies', () => {
      const LARGE = 'DROP_ME'.padEnd(1_000_000, 'b')
      const SMALL = '{"v":"DROP_ME"}'
      const urlOf = (i: number): string => `https://api.example.com/burst-${i}`
      const loadBlobs = async (text: string): Promise<void> => {
        await drain()
        FakeFileReader.instances.forEach((reader) => reader.load(text))
        await drain()
      }
      const upload = async (): Promise<string[]> => {
        const body = new TextEncoder().encode(LARGE)
        const answers = Array.from({ length: 17 }, (_unused, i) =>
          fetch(urlOf(i), { method: 'POST', headers: { 'content-type': 'text/plain' }, body }).then(
            () => 'answered',
            () => 'failed'
          )
        )
        const outcomes = [...new Set(await Promise.all(answers))]
        await drain()
        return outcomes
      }

      // Each body has the text DROP_ME. The limits take one of them.
      const bursts: Array<[string, number, () => Promise<void>]> = [
        [
          'large blob responses',
          17,
          async () => {
            for (let i = 0; i < 17; i++) {
              sendXhr(urlOf(i), { responseType: 'blob', response: new Blob([LARGE]) })
            }
            await loadBlobs(LARGE)
          },
        ],
        [
          "small responses of React Native's fetch",
          33,
          async () => {
            const { fetch: whatwgFetch } = createRequire(require.resolve('react-native/package.json'))('whatwg-fetch')
            const answers = Array.from({ length: 33 }, (_unused, i) => {
              appResponse = () => whatwgFetch(urlOf(i))
              return fetch(urlOf(i))
            })
            for (const xhr of FakeXMLHttpRequest.instances) {
              xhr.receiveHeaders()
              xhr.complete(new Blob([SMALL]))
            }
            await loadBlobs(SMALL)
            expect((await Promise.all(answers)).map(({ status }) => status)).toEqual(Array(33).fill(200))
          },
        ],
        [
          'uploads by XMLHttpRequest',
          17,
          async () => {
            const body = new TextEncoder().encode(LARGE)
            const xhrs = Array.from({ length: 17 }, (_unused, i) => startXhr(urlOf(i), '', body))
            for (const xhr of xhrs) {
              // An image, so that no response body takes room.
              xhr.receiveHeaders({ headers: 'content-type: image/png\r\n' })
              xhr.complete('')
            }
            await drain()
          },
        ],
        [
          'uploads by a fetch that is answered',
          17,
          async () => {
            appResponse = () => new Response(null, { status: 204 })
            expect(await upload()).toEqual(['answered'])
          },
        ],
        [
          'uploads by a fetch that fails',
          17,
          async () => {
            appResponse = () => {
              throw new Error('offline')
            }
            expect(await upload()).toEqual(['failed'])
          },
        ],
      ]
      const hasBody = ({ requestBody, responseBody }: { requestBody?: string; responseBody?: string }): boolean =>
        (requestBody ?? responseBody ?? '').includes('DROP_ME')

      it.each(bursts)(
        'does not let it past a mask callback that filters by body, for %s',
        async (_name, count, run) => {
          const seen: boolean[] = []
          await createClient({
            maskCapturedNetworkRequest: (request) => {
              seen.push(hasBody(request))
              return hasBody(request) ? null : request
            },
          })
          await run()
          expect(recorded()).toEqual([])
          expect(seen).toEqual(Array(count - 1).fill(true))
        }
      )

      it.each(bursts)('keeps its timing without a mask callback, for %s', async (_name, count, run) => {
        await createClient()
        await run()
        expect(
          recorded()
            .map((item) => item.name)
            .sort()
        ).toEqual(Array.from({ length: count }, (_unused, i) => urlOf(i)).sort())
        expect(recorded().filter((item) => !hasBody(item))).toHaveLength(1)
      })

      it('does not let it past the mask callback of another client', async () => {
        const seen: boolean[] = []
        await createClient({
          maskCapturedNetworkRequest: (request) => {
            seen.push(hasBody(request))
            return request
          },
        })
        await createClient()
        for (let i = 0; i < 33; i++) {
          sendXhr(urlOf(i), { responseType: 'blob', response: new Blob([SMALL]) })
        }
        await loadBlobs(SMALL)
        expect(seen).toEqual(Array(32).fill(true))
        expect(recorded()).toHaveLength(32)
      })
    })
  })

  describe('a fetch of the app that returns more than a promise', () => {
    const OWN_URL = 'https://api.example.com/own'
    const LARGE = new Uint8Array(1_000_000).fill(97)
    // The rest still goes to the fetch below it.
    const installFetch = (send: () => unknown): void => {
      const otherFetch = globalThis.fetch
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
        input === OWN_URL ? send() : otherFetch(input, init)) as typeof fetch
    }
    const expectOnlyNextRecorded = async (): Promise<void> => {
      await drain()
      expect(recorded()).toEqual([])
      await (await fetch(APP_URL)).text()
      await drain()
      expect(recorded().map((item) => item.name)).toEqual([APP_URL])
    }

    const cancel = vi.fn()
    const progress = vi.fn()
    class Download extends Promise<Response> {
      cancel(): void {
        cancel()
      }
      progress(listener: () => void): void {
        progress(listener)
      }
    }
    it.each<[string, (response: Response) => Promise<Response>]>([
      ['of its own', (response) => Object.assign(Promise.resolve(response), { cancel, progress })],
      ['of a subclass', (response) => Download.resolve(response)],
      [
        'behind getters',
        (response) =>
          Object.defineProperties(Promise.resolve(response), {
            cancel: { get: () => cancel },
            progress: { get: () => progress },
          }),
      ],
    ])('leaves the app its promise with methods %s, and does not record the request', async (_name, make) => {
      const response = new Response('own')
      const promise = make(response)
      installFetch(() => promise)
      await createClient()
      const returned = fetch(OWN_URL) as Download
      expect(returned).toBe(promise)
      const listener = (): void => undefined
      returned.cancel()
      returned.progress(listener)
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(progress).toHaveBeenCalledWith(listener)
      expect(await returned).toBe(response)
      expect(await response.text()).toBe('own')
      await expectOnlyNextRecorded()
    })

    it.each<[string, unknown]>([
      ['undefined', undefined],
      ['null', null],
      ['a string', 'own'],
      ['a response', new Response('own')],
      ['an object with a then() that returns nothing', { then: () => undefined }],
      [
        'an object that cannot be inspected',
        new Proxy(Promise.resolve(), {
          ownKeys: () => {
            throw new Error('No keys')
          },
        }),
      ],
    ])('gives the app %s as it is', async (_name, value) => {
      installFetch(() => value)
      await createClient()
      // Not awaited: that would call then().
      expect((fetch(OWN_URL) as unknown) === value).toBe(true)
      await expectOnlyNextRecorded()
    })

    it('does not count such a request as in flight', async () => {
      const answers: unknown[] = [
        Object.assign(Promise.resolve(), { cancel }),
        // Like the one of React Native's fetch, which an XMLHttpRequest for the same URL can have recorded.
        Promise.resolve({ ok: true, status: 204, headers: new Headers(), _bodyInit: '' }),
      ]
      installFetch(() => answers.shift())
      await createClient()
      void fetch(OWN_URL)
      sendXhr(OWN_URL)
      await fetch(OWN_URL)
      await drain()
      expect(recorded()).toHaveLength(2)
    })

    it('does not keep the body of such a request, which would cost another upload its own', async () => {
      installFetch(() => Object.assign(Promise.resolve(), { cancel }))
      await createClient({ maskCapturedNetworkRequest: (request) => request })
      const upload = startXhr(APP_URL, '', LARGE)
      for (let i = 0; i < 16; i++) {
        void fetch(OWN_URL, { method: 'POST', body: LARGE })
      }
      upload.receiveHeaders({ headers: 'content-type: image/png\r\n' })
      upload.complete('')
      await drain()
      expect(recorded().map((item) => item.requestBody?.length)).toEqual([LARGE.length])
    })

    it("records a request whose promise comes from React Native's Promise polyfill", async () => {
      const requirePolyfill = createRequire(createRequire(import.meta.url).resolve('react-native/package.json'))
      const PolyfillPromise = requirePolyfill('promise/setimmediate/es6-extensions') as PromiseConstructor
      requirePolyfill('promise/setimmediate/done')
      requirePolyfill('promise/setimmediate/finally')
      installFetch(() => {
        const promise = new PolyfillPromise((resolve) => setTimeout(() => resolve(new Response('own')), 0))
        void promise.then(() => undefined)
        return promise
      })
      await createClient()
      const nativePromise = globalThis.Promise
      let returned: Promise<Response>
      globalThis.Promise = PolyfillPromise
      try {
        returned = fetch(OWN_URL)
      } finally {
        globalThis.Promise = nativePromise
      }
      // The polyfill settles in timers.
      const text = (async () => (await returned).text())()
      await vi.advanceTimersByTimeAsync(10)
      expect(await text).toBe('own')
      await drain()
      expect(recorded()).toMatchObject([{ name: OWN_URL, responseStatus: 200, responseBody: 'own' }])
    })
  })

  describe('a response that the app never reads', () => {
    it.each<[string, () => Response]>([
      ['with a stream', () => new Response('{"ok":true}', { headers: JSON_HEADERS })],
      [
        'without a stream',
        () => ({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), text: async () => '{"ok":true}' }) as any,
      ],
    ])('is not recorded %s, while a response that is read is', async (_name, respond) => {
      await createClient()
      appResponse = respond
      const unread = await fetch('https://api.example.com/unread')
      expect(unread.status).toBe(200)
      await (await fetch('https://api.example.com/read')).text()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(recorded().map((item) => item.name)).toEqual(['https://api.example.com/read'])
    })
  })

  describe('a stream with a declared length', () => {
    type Reader = ReadableStreamDefaultReader<Uint8Array>
    const CHUNKS = ['{"part":1,', '"rest":2}']
    const BODY = CHUNKS.join('')
    const FIRST = String(CHUNKS[0].length)
    let sourceReads: number

    // Gives one chunk for each read, after `delays`, and then ends, fails or waits for ever.
    const respondWith = (
      headers: Record<string, string>,
      { end = 'close', delays = [] }: { end?: 'close' | 'fail' | 'wait'; delays?: number[] } = {}
    ): void => {
      sourceReads = 0
      appResponse = () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              async pull(controller) {
                const index = sourceReads++
                if (delays[index]) {
                  await new Promise((resolve) => setTimeout(resolve, delays[index]))
                }
                if (index < CHUNKS.length) {
                  controller.enqueue(new TextEncoder().encode(CHUNKS[index]))
                } else if (end === 'close') {
                  controller.close()
                } else if (end === 'fail') {
                  controller.error(new Error('connection-reset'))
                } else {
                  await new Promise(() => {})
                }
              },
            },
            { highWaterMark: 0 }
          ),
          { headers: { ...JSON_HEADERS, ...headers } }
        )
    }
    const readChunk = async (reader: Reader): Promise<string | undefined> => {
      const { done, value } = await reader.read()
      return done ? undefined : new TextDecoder().decode(value)
    }
    const readToEnd = async (reader: Reader): Promise<string[]> => {
      const seen: string[] = []
      for (let chunk = await readChunk(reader); chunk !== undefined; chunk = await readChunk(reader)) {
        seen.push(chunk)
      }
      return seen
    }
    const wait = async (ms = 1): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms)
      await vi.advanceTimersByTimeAsync(1)
    }

    it.each<[string, 'wait' | 'fail', number, (reader: Reader, response: Response) => Promise<unknown>]>([
      ['stops', 'wait', 2, async () => undefined],
      ['cancels', 'wait', 2, async (reader) => reader.cancel()],
      [
        'reads again and cancels while it waits',
        'wait',
        3,
        async (reader) => {
          void reader.read()
          await wait(500)
          expect(recorded()).toHaveLength(0)
          await reader.cancel()
        },
      ],
      [
        'reads again and the connection fails',
        'fail',
        3,
        async (reader) => expect(reader.read()).rejects.toThrow('connection-reset'),
      ],
      [
        'lets go and calls text()',
        'wait',
        2,
        async (reader, response) => {
          reader.releaseLock()
          await expect(response.text()).rejects.toBeInstanceOf(TypeError)
        },
      ],
    ])('is recorded once the app has all of it and %s', async (_name, end, expectedReads, use) => {
      await createClient()
      respondWith({ 'content-length': String(BODY.length) }, { end, delays: [0, 40] })
      const response = await fetch(APP_URL)
      const reader = response.body!.getReader()
      expect(await readChunk(reader)).toBe(CHUNKS[0])
      const second = readChunk(reader)
      await vi.advanceTimersByTimeAsync(40)
      expect(await second).toBe(CHUNKS[1])
      await use(reader, response)
      await wait(500)
      expect(sourceReads).toBe(expectedReads)
      expect(recorded()).toMatchObject([{ responseBody: BODY, transferSize: BODY.length, duration: 40 }])
    })

    it('is not recorded when replay stops right after the last byte', async () => {
      const client = await createClient()
      respondWith({ 'content-length': String(BODY.length) }, { end: 'wait' })
      const reader = (await fetch(APP_URL)).body!.getReader()
      await readChunk(reader)
      await readChunk(reader)
      await client.stopSessionRecording()
      await wait()
      expect(recorded()).toHaveLength(0)
    })

    it.each<[string, Record<string, string>]>([
      ['no Content-Encoding', {}],
      ['identity', { 'content-encoding': 'identity' }],
      ['gzip', { 'content-encoding': 'gzip' }],
    ])('waits for the end when a chunk ends at a length that is too short, with %s', async (_name, encoding) => {
      await createClient()
      respondWith({ ...encoding, 'content-length': FIRST }, { delays: [0, 100] })
      const reading = readToEnd((await fetch(APP_URL)).body!.getReader())
      await wait(50)
      expect(recorded()).toHaveLength(0)
      await wait(50)
      expect(await reading).toEqual(CHUNKS)
      await wait()
      expect(recorded()).toMatchObject([{ responseBody: BODY, transferSize: BODY.length }])
    })

    it('waits for the end of a compressed response also when the app pauses at its length', async () => {
      await createClient()
      respondWith({ 'content-encoding': 'gzip', 'content-length': FIRST })
      const reader = (await fetch(APP_URL)).body!.getReader()
      await readChunk(reader)
      await wait(500)
      expect(recorded()).toHaveLength(0)
      expect(await readToEnd(reader)).toEqual([CHUNKS[1]])
      await wait()
      expect(recorded()).toMatchObject([{ responseBody: BODY, transferSize: BODY.length }])
    })

    it.each<[string, number, Record<string, string>]>([
      ['before its length', 1, { 'content-length': String(BODY.length) }],
      ['at the length of a compressed response', 1, { 'content-length': FIRST, 'content-encoding': 'gzip' }],
      ['past its length', 2, { 'content-length': FIRST }],
      ['without a length', 2, {}],
    ])('has no body or size when the app cancels %s', async (_name, chunks, headers) => {
      await createClient()
      respondWith(headers, { end: 'wait' })
      const reader = (await fetch(APP_URL)).body!.getReader()
      const reads = Array.from({ length: chunks }, () => reader.read())
      await Promise.all(reads)
      await reader.cancel()
      await wait()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0]).not.toHaveProperty('responseBody')
      expect(recorded()[0]).not.toHaveProperty('transferSize')
    })

    it.each<[string, 'slice' | 'set', Record<string, string>]>([
      ['the copy of a chunk', 'slice', {}],
      ['the copy of a chunk, with a length', 'slice', { 'content-length': String(BODY.length) }],
      ['the merge', 'set', {}],
      ['the merge, with a length', 'set', { 'content-length': String(BODY.length) }],
    ])('reaches the app in full and is recorded without a body when %s fails', async (_name, method, headers) => {
      await createClient()
      respondWith(headers)
      await withFailingCall(Uint8Array.prototype, method, async () => {
        expect(await readToEnd((await fetch(APP_URL)).body!.getReader())).toEqual(CHUNKS)
        await wait()
      })
      respondWith(headers)
      await readToEnd((await fetch(APP_URL)).body!.getReader())
      await wait()
      expect(recorded()).toMatchObject([
        { responseStatus: 200, transferSize: BODY.length, duration: expect.any(Number) },
        { responseBody: BODY, transferSize: BODY.length },
      ])
      expect(recorded()[0]).not.toHaveProperty('responseBody')
    })

    it('is recorded without a body when the merge fails after the app stopped at its length', async () => {
      await createClient()
      respondWith({ 'content-length': String(BODY.length) }, { end: 'wait' })
      await withFailingCall(Uint8Array.prototype, 'set', async () => {
        const reader = (await fetch(APP_URL)).body!.getReader()
        expect([await readChunk(reader), await readChunk(reader)]).toEqual(CHUNKS)
        await wait()
      })
      expect(recorded()).toMatchObject([{ responseStatus: 200, transferSize: BODY.length }])
      expect(recorded()[0]).not.toHaveProperty('responseBody')
    })

    it.each<[string, 'slice' | 'set', Record<string, string>]>([
      ['the copy of a chunk', 'slice', {}],
      ['the merge', 'set', { 'content-length': String(BODY.length) }],
    ])('gives the app the error of its own read when %s failed too', async (_name, method, headers) => {
      await createClient()
      respondWith(headers, { end: 'fail' })
      await withFailingCall(Uint8Array.prototype, method, async () => {
        const reader = (await fetch(APP_URL)).body!.getReader()
        await reader.read()
        await reader.read()
        await expect(reader.read()).rejects.toThrow('connection-reset')
        await wait()
      })
      expect(recorded()).toMatchObject([{ responseStatus: 200 }])
      expect(recorded()[0]).not.toHaveProperty('responseBody')
    })

    describe('and a clone', () => {
      it('is recorded once when the app reads all of the clone, stops, and reads the original later', async () => {
        await createClient()
        respondWith({ 'content-length': String(BODY.length) })
        const response = await fetch(APP_URL)
        const reader = response.clone().body!.getReader()
        await readChunk(reader)
        await readChunk(reader)
        await wait()
        expect(recorded()).toMatchObject([{ responseBody: BODY, transferSize: BODY.length }])
        expect(await response.text()).toBe(BODY)
        await wait()
        expect(recorded()).toHaveLength(1)
      })

      it('waits for the end while one of them reads past a length that is too short', async () => {
        await createClient()
        respondWith({ 'content-length': FIRST }, { delays: [0, 100] })
        const response = await fetch(APP_URL)
        const reading = readToEnd(response.clone().body!.getReader())
        await wait()
        // Gets the same first chunk while the clone waits for the second one.
        expect(await readChunk(response.body!.getReader())).toBe(CHUNKS[0])
        await wait(50)
        expect(recorded()).toHaveLength(0)
        await wait(50)
        expect(await reading).toEqual(CHUNKS)
        await wait()
        expect(recorded()).toMatchObject([{ responseBody: BODY, transferSize: BODY.length }])
      })
    })
  })

  describe('a clone read that fails', () => {
    it.each<[string, (response: Response) => Promise<unknown>]>([
      ['formData() of the clone', (response) => response.clone().formData()],
      [
        'the second read of the clone',
        async (response) => {
          const clone = response.clone()
          void clone.body!.cancel()
          return clone.formData()
        },
      ],
    ])('keeps the body that the app reads from the original after %s', async (_name, failingRead) => {
      await createClient()
      const response = await fetch(APP_URL)
      await expect(failingRead(response)).rejects.toBeInstanceOf(TypeError)
      expect(await response.text()).toBe('{"ok":true}')
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['{"ok":true}'])
    })

    it('keeps the body of the original when the clone is read again after a failed read', async () => {
      await createClient()
      const response = await fetch(APP_URL)
      const clone = response.clone()
      const failing = clone.formData()
      const held = clone.text()
      await expect(held).rejects.toBeInstanceOf(TypeError)
      await expect(failing).rejects.toBeInstanceOf(TypeError)
      await clone.text().catch(() => {})
      expect(await response.text()).toBe('{"ok":true}')
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['{"ok":true}'])
    })

    it('does not leave a second read of the clone waiting', async () => {
      await createClient()
      const response = await fetch(APP_URL)
      const clone = response.clone()
      await expect(clone.formData()).rejects.toBeInstanceOf(TypeError)
      await clone.text().catch(() => {})
      expect(await response.text()).toBe('{"ok":true}')
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['{"ok":true}'])
    })

    describe('formData() that leaves the body unlocked', () => {
      const readStream = async (response: Response): Promise<string> => {
        const reader = response.body!.getReader()
        let text = ''
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
          text += new TextDecoder().decode(next.value)
        }
        return text
      }
      const unsupported = async (): Promise<FormData> => {
        throw new TypeError('Not supported')
      }
      const readsThenFails = async function (this: Response): Promise<FormData> {
        const reader = this.body!.getReader()
        while (!(await reader.read()).done) {
          // Use up the body.
        }
        reader.releaseLock()
        throw new TypeError('Not a form')
      }

      it.each<[string, () => Promise<FormData>, (clone: Response, original: Response) => Promise<string[]>, string[]]>([
        ['the clone, which still has it', unsupported, async (clone) => [await clone.text()], ['{"ok":true}']],
        [
          'the stream of the clone, which still has it',
          unsupported,
          async (clone) => [await readStream(clone)],
          ['{"ok":true}'],
        ],
        [
          'the original after the stream of the clone was empty',
          readsThenFails,
          async (clone, original) => [await readStream(clone), await original.text()],
          ['', '{"ok":true}'],
        ],
        [
          'the original after the clone lost it',
          readsThenFails,
          async (clone, original) => [await clone.text().catch((error) => error.name), await original.text()],
          ['TypeError', '{"ok":true}'],
        ],
      ])('records the body when the app then reads %s', async (_name, formData, read, seen) => {
        const spy = vi.spyOn(Response.prototype, 'formData').mockImplementation(formData)
        try {
          await createClient()
          const response = await fetch(APP_URL)
          const clone = response.clone()
          await expect(clone.formData()).rejects.toBeInstanceOf(TypeError)
          expect(await read(clone, response)).toEqual(seen)
        } finally {
          spy.mockRestore()
        }
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual(['{"ok":true}'])
      })
    })

    it('records the request once without a body when the last branch fails too', async () => {
      await createClient()
      const response = await fetch(APP_URL)
      const clone = response.clone()
      await expect(clone.formData()).rejects.toBeInstanceOf(TypeError)
      await expect(response.formData()).rejects.toBeInstanceOf(TypeError)
      await drain()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0].responseBody).toBeUndefined()
    })
  })

  describe('record limits', () => {
    const sendMany = async (count: number): Promise<number> => {
      for (let i = 0; i < count; i++) {
        sendXhr(`https://api.example.com/burst-${i}`)
      }
      await drain()
      return recorded().length
    }

    it('keeps a burst of requests that carry only timing', async () => {
      await createClient({}, { remoteRecordBody: false })
      expect(await sendMany(100)).toBe(100)
    })

    it('still bounds the requests that carry only timing', async () => {
      await createClient({}, { remoteRecordBody: false })
      expect(await sendMany(1_100)).toBe(1_024)
    })

    it.each<[string, PostHogSessionReplayConfig, Partial<PostHogSessionReplayNetworkState>]>([
      ['bodies', {}, {}],
      ['headers', { captureNetworkHeaders: true }, { remoteRecordBody: false }],
      ['work for the callback', { maskCapturedNetworkRequest: (request) => request }, { remoteRecordBody: false }],
    ])('limits requests that carry %s to 32', async (_name, config, state) => {
      await createClient(config, state)
      expect(await sendMany(40)).toBe(32)
    })

    it('keeps room for timing when the requests with bodies are at their limit', async () => {
      await createClient()
      for (let i = 0; i < 40; i++) {
        sendXhr(`https://api.example.com/body-${i}`)
      }
      for (let i = 0; i < 20; i++) {
        sendXhr(`https://api.example.com/no-content-${i}`, { status: 204, response: '' })
        sendXhr(`https://api.example.com/empty-${i}`, { response: '' })
      }
      await drain()
      const names = recorded().map((item) => item.name)
      expect(names.filter((name) => name.includes('/body-'))).toHaveLength(32)
      expect(names.filter((name) => name.includes('/no-content-'))).toHaveLength(20)
      expect(names.filter((name) => name.includes('/empty-'))).toHaveLength(20)
    })
  })

  describe('an XMLHttpRequest that ends early', () => {
    it('keeps the status and headers it had when the app aborts', async () => {
      await createClient({ captureNetworkHeaders: true })
      const xhr = startXhr()
      xhr.receiveHeaders({ headers: 'content-type: application/json\r\ncontent-length: 500\r\nx-mark: a\r\n' })
      vi.advanceTimersByTime(250)
      xhr.abort()
      expect(xhr.status).toBe(0)
      await drain()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0]).toMatchObject({ responseStatus: 200, duration: 250, responseHeaders: { 'x-mark': 'a' } })
      expect(recorded()[0]).not.toHaveProperty('transferSize')
      expect(recorded()[0]).not.toHaveProperty('responseBody')
    })

    it('has no status when the app aborts before the response', async () => {
      await createClient({ captureNetworkHeaders: true })
      startXhr().abort()
      await drain()
      expect(recorded()).toHaveLength(1)
      expect(recorded()[0]).not.toHaveProperty('responseStatus')
      expect(recorded()[0]).not.toHaveProperty('responseHeaders')
    })

    it('records nothing more when the app aborts a finished request', async () => {
      await createClient()
      const xhr = startXhr()
      xhr.receiveHeaders()
      xhr.complete('{"ok":true}')
      xhr.abort()
      await drain()
      expect(recorded()).toMatchObject([{ responseStatus: 200, responseBody: '{"ok":true}' }])
    })

    it('does not switch React Native to incremental delivery of the response', async () => {
      await createClient()
      sendXhr(APP_URL)
      expect([...FakeXMLHttpRequest.listenedTo]).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^(readystatechange|progress)$/)])
      )
    })

    it('restores abort() on shutdown', async () => {
      const original = FakeXMLHttpRequest.prototype.abort
      const client = await createClient()
      expect(FakeXMLHttpRequest.prototype.abort).not.toBe(original)
      vi.useRealTimers()
      await client.shutdown()
      expect(FakeXMLHttpRequest.prototype.abort).toBe(original)
    })
  })

  describe("an XMLHttpRequest with responseType 'arraybuffer'", () => {
    const BODY = '{"ok":true}'
    const bufferOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer
    const send = (response: unknown, answer: XhrAnswer = {}): void =>
      sendXhr(APP_URL, { responseType: 'arraybuffer', response, ...answer })

    it.each<[string, () => unknown, string | undefined, number | undefined]>([
      ['text', () => bufferOf(BODY), BODY, BODY.length],
      ['text outside ASCII', () => bufferOf('añ日😀'), 'añ日😀', 10],
      ['the marker for more than the size limit', () => new ArrayBuffer(1_000_001), BODY_TOO_LARGE_MARKER, 1_000_001],
      ['no body for bytes that are not text', () => new Uint8Array([0xff, 0xfe]).buffer, undefined, 2],
      ['no body for no bytes', () => new ArrayBuffer(0), undefined, undefined],
      ['no body for a buffer that never came', () => null, undefined, undefined],
    ])('records %s', async (_name, makeResponse, responseBody, transferSize) => {
      await createClient()
      send(makeResponse())
      await drain()
      expect(recorded().map((item) => [item.responseBody, item.transferSize])).toEqual([[responseBody, transferSize]])
    })

    it('decodes the charset of the Content-Type', async () => {
      await createClient()
      send(new Uint8Array([0xe9]).buffer, { headers: 'content-type: text/plain; charset=iso-8859-1\r\n' })
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['é'])
    })

    it.each<[string, XhrAnswer, string | undefined]>([
      ['a content type that is never recorded', { headers: 'content-type: image/png\r\n' }, undefined],
      ['a denied final host', { responseURL: DENIED_URL }, DENIED_MARKER],
    ])('does not copy a buffer from %s', async (_name, answer, responseBody) => {
      await createClient()
      const slice = vi.spyOn(Uint8Array.prototype, 'slice')
      try {
        const xhr = startXhr(APP_URL, 'arraybuffer')
        xhr.addEventListener('load', () => void xhr.response)
        xhr.receiveHeaders(answer)
        xhr.complete(bufferOf(BODY))
        expect(slice).not.toHaveBeenCalled()
      } finally {
        slice.mockRestore()
      }
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual([responseBody])
    })

    it('copies nothing once body capture is off', async () => {
      await createClient()
      const xhr = startXhr(APP_URL, 'arraybuffer')
      xhr.receiveHeaders()
      pushNativeState({ remoteRecordBody: false })
      const slice = vi.spyOn(Uint8Array.prototype, 'slice')
      try {
        xhr.complete(bufferOf(BODY))
        expect(slice).not.toHaveBeenCalled()
      } finally {
        slice.mockRestore()
      }
    })

    it.each(['readystatechange', 'load'])(
      'records the received bytes when a %s handler decrypts them',
      async (event) => {
        await createClient()
        const buffer = bufferOf('{"note":"cipher"}')
        const xhr = startXhr(APP_URL, 'arraybuffer')
        const seen: unknown[] = []
        xhr.addEventListener(event, () => {
          if (xhr.readyState === 4) {
            seen.push(xhr.response)
            new Uint8Array(xhr.response as ArrayBuffer).set(new TextEncoder().encode('{"note":"plain!"}'))
          }
        })
        xhr.receiveHeaders()
        xhr.complete(buffer)
        expect(seen).toEqual([buffer])
        expect(seen[0]).toBe(buffer)
        expect(xhr.response).toBe(buffer)
        expect(Object.getOwnPropertyDescriptor(xhr, 'response')).toBeUndefined()
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual(['{"note":"cipher"}'])
      }
    )

    it('records the received bytes when a load handler moves the buffer away', async () => {
      await createClient()
      const xhr = startXhr(APP_URL, 'arraybuffer')
      xhr.addEventListener('load', () => {
        const buffer = xhr.response as ArrayBuffer
        structuredClone(buffer, { transfer: [buffer] })
      })
      xhr.receiveHeaders()
      xhr.complete(bufferOf(BODY))
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual([BODY])
    })

    it('drops the record when its body no longer fits', async () => {
      await createClient({ maskCapturedNetworkRequest: (request) => request })
      for (let i = 0; i < 17; i++) {
        send(bufferOf('t'.repeat(1_000_000)))
      }
      await drain()
      expect(recorded()).toHaveLength(16)
    })

    it('is used again for a second request', async () => {
      await createClient()
      const xhr = startXhr(APP_URL, 'arraybuffer')
      xhr.receiveHeaders()
      xhr.complete(bufferOf('"first"'))
      ;(xhr as unknown as XMLHttpRequest).open('GET', APP_URL)
      xhr.send()
      xhr.receiveHeaders()
      xhr.complete(bufferOf('"second"'))
      await drain()
      expect(recorded().map((item) => item.responseBody)).toEqual(['"first"', '"second"'])
    })
  })

  describe('an error in the work of the SDK on a body', () => {
    const BODY = '{"ok":true}'
    const REQUEST = '{"sent":1}'
    // The size of a text comes from here when it cannot be measured.
    const LENGTH = { 'content-length': String(BODY.length) }
    const XHR_HEADERS = `content-type: application/json\r\ncontent-length: ${BODY.length}\r\n`
    const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)
    const blob = new Blob([BODY])
    const loadBlob = (): void => FakeFileReader.instances[0].load(BODY)

    it.each<[string, object, string, () => Promise<unknown>, unknown]>([
      [
        'arrayBuffer()',
        Uint8Array.prototype,
        'slice',
        async () => new TextDecoder().decode(await (await fetch(APP_URL)).arrayBuffer()),
        BODY,
      ],
      ['text()', TextEncoder.prototype, 'encode', async () => (await fetch(APP_URL)).text(), BODY],
      [
        'json()',
        TextEncoder.prototype,
        'encode',
        async () => {
          appResponse = () => expoResponse(BODY, { headers: { 'content-length': String(BODY.length) } })
          return (await fetch(APP_URL)).json()
        },
        { ok: true },
      ],
      [
        'blob()',
        TextEncoder.prototype,
        'encode',
        async () => {
          const { size } = await (await fetch(APP_URL)).blob()
          loadBlob()
          return size
        },
        BODY.length,
      ],
      [
        "an XMLHttpRequest with responseType 'arraybuffer'",
        Uint8Array.prototype,
        'slice',
        async () => sendXhr(APP_URL, { responseType: 'arraybuffer', response: bytesOf(BODY).buffer }),
        undefined,
      ],
      [
        "an XMLHttpRequest with responseType 'text'",
        TextEncoder.prototype,
        'encode',
        async () => sendXhr(APP_URL, { response: BODY, headers: XHR_HEADERS }),
        undefined,
      ],
      [
        "an XMLHttpRequest with responseType 'blob'",
        TextEncoder.prototype,
        'encode',
        async () => {
          sendXhr(APP_URL, { responseType: 'blob', response: blob })
          loadBlob()
        },
        undefined,
      ],
    ])('omits only the response body of %s', async (_name, target, method, read, seen) => {
      await createClient()
      const bytes = bytesOf(BODY)
      appResponse = () =>
        new Response(bytes as BodyInit, {
          headers: { ...JSON_HEADERS, ...(target === TextEncoder.prototype && LENGTH) },
        })
      await withFailingCall(target, method, async () => {
        expect(await read()).toEqual(seen)
        await drain()
      })
      sendXhr(APP_URL, { response: BODY })
      await drain()
      expect(recorded()).toMatchObject([
        { responseStatus: 200, transferSize: BODY.length, duration: expect.any(Number) },
        { responseBody: BODY },
      ])
      expect(recorded()[0]).not.toHaveProperty('responseBody')
    })

    it('passes on a chunk whose buffer was moved away', async () => {
      await createClient()
      const chunk = bytesOf(BODY)
      structuredClone(chunk.buffer, { transfer: [chunk.buffer as ArrayBuffer] })
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(chunk)
          controller.close()
        },
      })
      appResponse = () => ({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), body }) as Response
      const reader = (await fetch(APP_URL)).body!.getReader()
      expect((await reader.read()).value).toBe(chunk)
      expect((await reader.read()).done).toBe(true)
      await drain()
      expect(recorded()).toMatchObject([{ responseStatus: 200 }])
      expect(recorded()[0]).not.toHaveProperty('responseBody')
    })

    it('records a blob() result whose size cannot be read', async () => {
      await createClient()
      const closedBlob = Object.defineProperty({}, 'size', {
        get: () => {
          throw new Error('Blob has been closed')
        },
      })
      appResponse = () => {
        const response = expoResponse(BODY)
        Object.getPrototypeOf(response).blob = async () => closedBlob
        return response
      }
      try {
        expect(await (await fetch(APP_URL)).blob()).toBe(closedBlob)
      } finally {
        delete (ExpoResponse.prototype as { blob?: unknown }).blob
      }
      await drain()
      expect(recorded()).toMatchObject([{ responseStatus: 200 }])
    })

    const sends: Array<[string, (body: string | Uint8Array) => Promise<unknown>]> = [
      ['fetch', async (body) => (await fetch(APP_URL, { method: 'POST', body: body as BodyInit })).text()],
      [
        'an XMLHttpRequest',
        async (body) => {
          const xhr = startXhr(APP_URL, '', body as string)
          xhr.receiveHeaders()
          xhr.complete(BODY)
        },
      ],
    ]

    it.each(sends)('omits only the request body of %s', async (_name, send) => {
      await createClient()
      await withFailingCall(Uint8Array.prototype, 'slice', () => send(bytesOf(REQUEST)).then(drain))
      expect(recorded()).toMatchObject([
        { responseStatus: 200, responseBody: BODY, transferSize: REQUEST.length + BODY.length },
      ])
      expect(recorded()[0]).not.toHaveProperty('requestBody')
    })

    it.each(sends)('omits only the size of %s when the request body cannot be measured', async (_name, send) => {
      await createClient()
      const bytes = bytesOf(BODY)
      appResponse = () => new Response(bytes as BodyInit, { headers: JSON_HEADERS })
      await withFailingCall(TextEncoder.prototype, 'encode', () => send(REQUEST).then(drain))
      expect(recorded()).toMatchObject([{ responseStatus: 200, requestBody: REQUEST, responseBody: BODY }])
      expect(recorded()[0]).not.toHaveProperty('transferSize')
    })

    it.each(['request', 'response'])('omits only the %s body when its check fails', async (failing) => {
      await createClient()
      const bodies = { request: '{"password":"sent"}', response: '{"password":"received"}' }
      const slice = String.prototype.slice
      const xhr = startXhr(APP_URL, '', bodies.request)
      xhr.receiveHeaders()
      xhr.complete(bodies.response)
      const spy = vi.spyOn(String.prototype, 'slice').mockImplementation(function (this: string, ...args) {
        if (String(this) === bodies[failing as keyof typeof bodies]) {
          throw new RangeError('Out of memory')
        }
        return slice.apply(this, args)
      })
      try {
        await drain()
      } finally {
        spy.mockRestore()
      }
      const redacted = {
        requestBody: '[SessionRecording] Request body redacted as might contain: password',
        responseBody: '[SessionRecording] Response body redacted as might contain: password',
      }
      const omitted = `${failing}Body` as keyof typeof redacted
      expect(recorded()).toMatchObject([{ responseStatus: 200, transferSize: 42 }])
      expect(recorded().map(({ requestBody, responseBody }) => ({ requestBody, responseBody }))).toEqual([
        { ...redacted, [omitted]: undefined },
      ])
    })
  })

  describe('text that the platform could not decode', () => {
    const LOSSY = 'abc\uFFFDdef'
    const nonStreaming = (text: string, headers: Record<string, string>): Response =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ ...JSON_HEADERS, ...headers }),
        text: async () => text,
      }) as any

    const reads: Array<[string, (text: string, length?: number) => Promise<unknown>]> = [
      [
        'XMLHttpRequest',
        async (text, length) =>
          sendXhr(APP_URL, {
            response: text,
            headers: `content-type: text/plain\r\n${length ? `content-length: ${length}\r\n` : ''}`,
          }),
      ],
      [
        'fetch without a stream',
        async (text, length): Promise<void> => {
          appResponse = () => nonStreaming(text, length ? { 'content-length': String(length) } : {})
          expect(await (await fetch(APP_URL)).text()).toBe(text)
        },
      ],
    ]

    describe.each(reads)('%s', (_name, read) => {
      it('omits the body and does not measure it', async () => {
        await createClient()
        await read(LOSSY)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0]).not.toHaveProperty('responseBody')
        expect(recorded()[0]).not.toHaveProperty('transferSize')
      })

      it('takes the size from Content-Length', async () => {
        await createClient()
        await read(LOSSY, 7)
        await drain()
        expect(recorded().map((item) => item.transferSize)).toEqual([7])
      })

      it('keeps other text outside ASCII', async () => {
        await createClient()
        await read('añ日😀')
        await drain()
        expect(recorded()).toMatchObject([{ responseBody: 'añ日😀', transferSize: 10 }])
      })
    })
  })
})
