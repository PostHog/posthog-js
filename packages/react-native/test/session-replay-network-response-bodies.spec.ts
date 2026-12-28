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

// Like React Native's XMLHttpRequest: abort() clears the response before it dispatches the events.
class FakeXMLHttpRequest {
  static listenedTo = new Set<string>()
  readyState = 0
  status = 0
  responseType: XMLHttpRequestResponseType = ''
  responseURL: string | undefined
  response: unknown = ''
  private _headers: string | null = null
  private _listeners: Record<string, Array<() => void>> = {}

  get responseText(): string {
    if (this.responseType !== '' && this.responseType !== 'text') {
      throw new Error('InvalidStateError')
    }
    return this.response as string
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
    this.response = response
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
  }
}

const startXhr = (url = APP_URL, responseType: XMLHttpRequestResponseType = '', body?: string): FakeXMLHttpRequest => {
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
      Object.defineProperty(new Response('{"res":1}', { headers: JSON_HEADERS }), 'url', descriptor)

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

    const responses: Array<[string, (text: string, headers?: Record<string, string>) => Response]> = [
      ['a Response', (text, headers) => new Response(text, { headers: { ...JSON_HEADERS, ...headers } })],
      [
        'a runtime without TextDecoder',
        (text, headers) => {
          Reflect.deleteProperty(globalThis, 'TextDecoder')
          return new Response(text, { headers: { ...JSON_HEADERS, ...headers } })
        },
      ],
      [
        'a response whose body is not a stream',
        (text, headers) =>
          Object.defineProperty(new Response(text, { headers: { ...JSON_HEADERS, ...headers } }), 'body', {
            value: null,
          }),
      ],
    ]

    describe.each(responses)('json() on %s', (_name, respond) => {
      const readJson = async (text: string, headers?: Record<string, string>): Promise<unknown> => {
        appResponse = () => respond(text, headers)
        return (await fetch(APP_URL)).json()
      }

      it('records the parsed value, with the size from Content-Length only', async () => {
        await createClient()
        expect(await readJson(PRETTY_JSON)).toEqual({ a: 1 })
        await readJson(PRETTY_JSON, { 'content-length': String(PRETTY_JSON.length) })
        await drain()
        expect(recorded().map((item) => [item.responseBody, item.transferSize])).toEqual([
          ['{"a":1}', undefined],
          ['{"a":1}', PRETTY_JSON.length],
        ])
      })

      it('omits a body whose card number the parsed value rounds', async () => {
        await createClient()
        await readJson(CARD_JSON)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0]).not.toHaveProperty('responseBody')
      })

      it('records the marker for a large value', async () => {
        await createClient()
        const big = 'a'.repeat(1_000_001)
        expect(await readJson(JSON.stringify({ big }))).toEqual({ big })
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual([BODY_TOO_LARGE_MARKER])
      })

      it('rejects with a SyntaxError for text that is not JSON', async () => {
        await createClient()
        await expect(readJson('plain words')).rejects.toBeInstanceOf(SyntaxError)
        await drain()
        expect(recorded()).toHaveLength(1)
      })

      it('reads as if it was not captured once body capture is off', async () => {
        await createClient()
        appResponse = () => respond('{"a":1}')
        const response = await fetch(APP_URL)
        pushNativeState({ remoteRecordBody: false })
        const text = vi.spyOn(Response.prototype, 'text')
        const json = vi.spyOn(Response.prototype, 'json')
        try {
          expect(await response.json()).toEqual({ a: 1 })
          expect(json).toHaveBeenCalledTimes(1)
          expect(text).not.toHaveBeenCalled()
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

      // Like expo/fetch, whose json() reads its own text() first.
      class ExpoResponse {
        readonly status = PAGE_INIT.status
        readonly headers = new Headers(PAGE_INIT.headers)
        constructor(private readonly _read: () => Promise<string>) {}
        async text(): Promise<string> {
          return this._read()
        }
        async json(): Promise<unknown> {
          return JSON.parse(await this.text())
        }
      }
      const expoResponse = (read: () => Promise<string>): Response => new ExpoResponse(read) as unknown as Response

      it.each<[string, () => Response]>([
        ['a Response', () => new Response(PAGE, PAGE_INIT)],
        ['expo/fetch', () => expoResponse(async () => PAGE)],
      ])('keeps the size of a whole body that is not JSON, for %s', async (_name, respond) => {
        await createClient()
        appResponse = respond
        await expect((await fetch(APP_URL)).json()).rejects.toBeInstanceOf(SyntaxError)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0]).toMatchObject({ responseStatus: 502, transferSize: PAGE.length })
        expect(recorded()[0]).not.toHaveProperty('responseBody')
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
        ['a transport error', () => expoResponse(failWith(new TypeError('Network request failed')))],
        ['an abort', () => expoResponse(failWith(new DOMException('Aborted', 'AbortError')))],
        ['a body that was already used', () => expoResponse(failWith(new TypeError('Body already used')))],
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

    const parsedReads: Array<[string, (value: unknown, headers?: string) => Promise<unknown>]> = [
      [
        'a custom json()',
        async (value) => {
          appResponse = () => customResponse(async () => value)
          return (await fetch(APP_URL)).json()
        },
      ],
      [
        "XMLHttpRequest with responseType 'json'",
        async (value, headers) => sendXhr(APP_URL, { responseType: 'json', response: value, headers }),
      ],
    ]

    describe.each(parsedReads)('%s', (_name, read) => {
      it('records a body that the parsed value holds exactly', async () => {
        await createClient()
        await read({ a: [1, -2.5, 'text', null, true] })
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual(['{"a":[1,-2.5,"text",null,true]}'])
      })

      it.each([
        ['an object', JSON.parse(CARD_JSON)],
        ['an array', JSON.parse('[1,[4479667352342682672]]')],
        ['a plain number', JSON.parse('4479667352342682672')],
      ])('omits a body with a number that lost digits in %s', async (_shape, value) => {
        await createClient()
        await read(value)
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0].responseBody).toBeUndefined()
      })

      it('serializes nothing when body capture is off', async () => {
        await createClient()
        const stringify = vi.spyOn(JSON, 'stringify')
        try {
          pushNativeState({ remoteRecordBody: false })
          await read({ a: 1 })
          expect(stringify).not.toHaveBeenCalled()
        } finally {
          stringify.mockRestore()
        }
        await drain()
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0].responseBody).toBeUndefined()
      })

      it('stops serializing at the size limit', async () => {
        await createClient()
        let visited = 0
        const value = Array.from({ length: 1_000 }, () =>
          Object.defineProperty({}, 'chunk', {
            enumerable: true,
            get: () => {
              visited++
              return 'a'.repeat(10_000)
            },
          })
        )
        await read(value)
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual([BODY_TOO_LARGE_MARKER])
        expect(visited).toBeLessThanOrEqual(101)
      })

      it.each<[string, unknown]>([
        ['numbers', Array(900_000).fill(0.1234567890123456)],
        ['booleans', Array(300_000).fill(false)],
        ['empty strings', Array(400_000).fill('')],
        ['short keys', Array(200_000).fill({ a: 1 })],
      ])('does not build a string over the size limit from %s', async (_shape, value) => {
        await createClient()
        const stringify = vi.spyOn(JSON, 'stringify')
        let longest = 0
        try {
          await read(value)
          longest = Math.max(...stringify.mock.results.map(({ value: text }) => String(text ?? '').length))
          expect(stringify).toHaveBeenCalled()
        } finally {
          stringify.mockRestore()
        }
        expect(longest).toBeLessThanOrEqual(1_000_000)
        await drain()
        expect(recorded().map((item) => item.responseBody)).toEqual([BODY_TOO_LARGE_MARKER])
      })

      it.each<[string, (filler: string) => unknown]>([
        ['an array', (filler) => [filler, 1.5, -2, true, false, null, '', [], [[]]]],
        ['an object', (filler) => ({ filler, a: 1.5, b: { c: [{}, { d: null }] }, e: undefined })],
        ['a string', (filler) => filler],
      ])('keeps %s of exactly the size limit', async (_shape, make) => {
        await createClient({ maskCapturedNetworkRequest: (request) => request })
        const value = make('x'.repeat(1_000_000 - JSON.stringify(make('')).length))
        const text = JSON.stringify(value)
        expect(text).toHaveLength(1_000_000)
        await read(value)
        await drain()
        expect(recorded()[0].responseBody === text).toBe(true)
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
        expect(records.map((item) => item.responseBody)).toEqual([BODY])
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
          expect(recorded().map((item) => item.responseBody)).toEqual([BODY_TOO_LARGE_MARKER])
        }
      })
    })

    it('keeps a json() that the app replaced on Response.prototype', async () => {
      await createClient()
      const platformJson = Response.prototype.json
      Response.prototype.json = async function () {
        return { patched: await platformJson.call(this) }
      }
      try {
        for (const [, make] of kinds.slice(0, 2)) {
          pluginMock.captureNetworkEvent.mockClear()
          const { seen, records } = await expectSame(make, async (response) => response.json())
          expect(seen).toEqual({ patched: { a: 1 } })
          expect(records.map((item) => item.responseBody)).toEqual(['{"patched":{"a":1}}'])
        }
      } finally {
        Response.prototype.json = platformJson
      }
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

    const jsonReads: Array<[string, (value: unknown) => Promise<unknown>]> = [
      [
        "XMLHttpRequest with responseType 'json'",
        async (value) => sendXhr(APP_URL, { responseType: 'json', response: value }),
      ],
      [
        'a custom json()',
        async (value) => {
          appResponse = () =>
            ({ ok: true, status: 200, headers: new Headers(JSON_HEADERS), json: async () => value }) as any
          return (await fetch(APP_URL)).json()
        },
      ],
    ]

    it.each(jsonReads)('does no work on a body it cannot keep, for %s', async (_name, read) => {
      await createClient()
      fillPayloadSlots()
      const toJSON = vi.fn(() => 'serialized')
      await read({ toJSON })
      expect(toJSON).not.toHaveBeenCalled()
      await drain()
      expect(recorded()).toHaveLength(32)
    })

    it.each(jsonReads)(
      'stops serializing once a body no longer fits next to the others, for %s',
      async (_name, read) => {
        await createClient({ maskCapturedNetworkRequest: (request) => request })
        for (let i = 0; i < 16; i++) {
          sendXhr(`https://api.example.com/fill-${i}`, { response: 't'.repeat(999_000) })
        }
        const toJSON = vi.fn(() => 'serialized')
        await read([...Array(999).fill('a'.repeat(1_000)), { toJSON }])
        const upload = startXhr(APP_URL, 'json', 'r'.repeat(15_000))
        upload.receiveHeaders()
        upload.complete([...Array(2).fill('a'.repeat(1_000)), { toJSON }])
        expect(toJSON).not.toHaveBeenCalled()
        await read({ fits: 'a'.repeat(15_000) })
        await drain()
        expect(recorded()).toHaveLength(17)
        expect(recorded()[16].responseBody).toHaveLength(15_011)
      }
    )

    it.each<[string, () => Promise<unknown>]>([
      ['XMLHttpRequest', async () => sendXhr(APP_URL)],
      ['fetch', async () => (await fetch(APP_URL)).text()],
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

    it.each<[string, PostHogSessionReplayConfig]>([
      ['headers', { captureNetworkHeaders: true }],
      ['a mask callback', { maskCapturedNetworkRequest: (request) => ({ ...request, url: `${request.url}?masked` }) }],
    ])('keeps the requests that finish while all blob reads are taken, with %s', async (_name, config) => {
      await createClient(config)
      for (let i = 0; i < 40; i++) {
        sendXhr(`https://api.example.com/blob-${i}`, { responseType: 'blob', response: new Blob(['{"b":1}']) })
      }
      await drain()
      expect(recorded()).toHaveLength(8)
      FakeFileReader.instances.forEach((reader) => reader.load())
      await drain()
      expect(recorded()).toHaveLength(40)
      expect(recorded().filter((item) => item.responseBody !== undefined)).toHaveLength(32)
      if (config.maskCapturedNetworkRequest) {
        expect(recorded().every((item) => item.name.endsWith('?masked'))).toBe(true)
      } else {
        expect(recorded().every((item) => item.responseHeaders !== undefined)).toBe(true)
      }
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
        await createClient()
        const spy = vi.spyOn(Response.prototype, 'formData').mockImplementation(formData)
        try {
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
