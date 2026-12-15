import { Platform } from 'react-native'
import { gunzipSync, gzipSync } from 'zlib'
import { PostHog, PostHogOptions } from '../src'
import { base64ToBytes } from '../src/compression'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'

const { pluginGzip } = vi.hoisted(() => ({ pluginGzip: vi.fn<(payload: string) => Promise<string | null>>() }))

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: undefined,
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => false),
    gzip: pluginGzip,
    setOptOut: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
    getSessionReplayDebugProperties: vi.fn(async () => ({})),
  },
}))

const AI_PATH = '/i/v1/ai/events'
const ANALYTICS_PATH = '/i/v1/analytics/events'
const LOGS_PATH = '/i/v1/logs'
// Past the 1 KB floor below which bodies skip native gzip.
const LARGE = 'x'.repeat(2048)

describe('React Native capture compression without CompressionStream', () => {
  const originalFetch = (globalThis as any).window.fetch
  const originalCompressionStream = (globalThis as any).CompressionStream
  let requests: { path: string; headers: Record<string, string>; body: string | Uint8Array }[]
  let posthog: PostHog | undefined

  beforeAll(() => {
    vi.useRealTimers()
    delete (globalThis as any).CompressionStream
  })

  afterAll(() => {
    ;(globalThis as any).CompressionStream = originalCompressionStream
    ;(globalThis as any).window.fetch = originalFetch
    vi.useFakeTimers()
  })

  beforeEach(() => {
    requests = []
    pluginGzip.mockReset()
    pluginGzip.mockImplementation(async (payload) => gzipSync(payload).toString('base64'))
    ;(globalThis as any).window.fetch = vi.fn(async (url: string, options: any) => {
      const path = new URL(String(url)).pathname
      if (path === AI_PATH || path === ANALYTICS_PATH || path === LOGS_PATH) {
        requests.push({ path, headers: options.headers, body: options.body })
      }
      return {
        status: 200,
        headers: { get: () => null },
        json: async () => ({ results: {} }),
        text: async () => '{"results":{}}',
      }
    })
  })

  afterEach(async () => {
    await posthog?.shutdown()
    posthog = undefined
  })

  const newPostHog = async (options: PostHogOptions = {}): Promise<PostHog> => {
    posthog = new PostHog('test-token', {
      flushInterval: 0,
      flushAt: 10,
      preloadFeatureFlags: false,
      captureAppLifecycleEvents: false,
      persistence: 'memory',
      ...options,
    })
    await posthog.ready()
    return posthog
  }

  const decoded = (body: string | Uint8Array): any =>
    JSON.parse(typeof body === 'string' ? body : gunzipSync(body).toString('utf8'))

  it('gzips analytics and AI requests with the plugin', async () => {
    const client = await newPostHog()

    client.capture('signed_up', { large: LARGE })
    client.captureAi('$ai_generation', { $ai_model: 'gpt-4o', large: LARGE })
    await client.flush()

    expect(requests.map((r) => [r.path, r.headers['Content-Encoding'], r.body instanceof Uint8Array])).toEqual(
      expect.arrayContaining([
        [ANALYTICS_PATH, 'gzip', true],
        [AI_PATH, 'gzip', true],
      ])
    )
    expect(requests).toHaveLength(2)
    const events = requests.flatMap((r) => decoded(r.body).batch.map((event: any) => event.event))
    expect(events.sort()).toEqual(['$ai_generation', 'signed_up'])
  })

  it('sends a body under 1 KB uncompressed without calling the plugin', async () => {
    const client = await newPostHog()

    client.capture('signed_up')
    await client.flush()

    const request = requests.find((r) => r.path === ANALYTICS_PATH)!
    expect(request.headers['Content-Encoding']).toBeUndefined()
    expect(pluginGzip).not.toHaveBeenCalled()
  })

  it('gzips OTLP logs with the plugin', async () => {
    const client = await newPostHog()

    client.captureLog({ body: 'hello', attributes: { large: LARGE } })
    await client.flushLogs()

    const request = requests.find((r) => r.path === LOGS_PATH)!
    expect(request.headers['Content-Encoding']).toBe('gzip')
    expect(decoded(request.body).resourceLogs[0].scopeLogs[0].logRecords[0].body.stringValue).toBe('hello')
  })

  it('sends OTLP logs uncompressed with a plugin that has no gzip', async () => {
    const plugin = OptionalReactNativePlugin as { gzip?: unknown }
    delete plugin.gzip
    try {
      const client = await newPostHog()

      client.captureLog({ body: 'hello' })
      await client.flushLogs()

      const request = requests.find((r) => r.path === LOGS_PATH)!
      expect(request.headers['Content-Encoding']).toBeUndefined()
      expect(typeof request.body).toBe('string')
    } finally {
      plugin.gzip = pluginGzip
    }
  })

  it('logs once when debug mode turns on and the plugin has no gzip', async () => {
    const plugin = OptionalReactNativePlugin as { gzip?: unknown }
    delete plugin.gzip
    try {
      const client = await newPostHog()
      const info = vi.spyOn((client as any)._logger, 'info').mockImplementation(() => {})

      client.debug(true)
      client.debug(false)
      client.debug(true)

      expect(info.mock.calls.filter(([message]) => String(message).includes('sent uncompressed'))).toHaveLength(1)
    } finally {
      plugin.gzip = pluginGzip
    }
  })

  it('does not log when the plugin can gzip', async () => {
    const client = await newPostHog()
    const info = vi.spyOn((client as any)._logger, 'info').mockImplementation(() => {})

    client.debug(true)

    expect(info.mock.calls.some(([message]) => String(message).includes('sent uncompressed'))).toBe(false)
  })

  describe('on Android', () => {
    // React Native's Android networking drops Content-Encoding from binary bodies, so gzip would arrive unlabeled.
    beforeEach(() => {
      Platform.OS = 'android'
    })
    afterEach(() => {
      Platform.OS = 'ios'
    })

    it('sends analytics, AI and OTLP logs uncompressed without calling the plugin', async () => {
      const client = await newPostHog()

      client.capture('signed_up', { large: LARGE })
      client.captureAi('$ai_generation', { large: LARGE })
      client.captureLog({ body: 'hello', attributes: { large: LARGE } })
      await client.flush()
      await client.flushLogs()

      expect(requests.map((r) => r.path).sort()).toEqual([AI_PATH, ANALYTICS_PATH, LOGS_PATH])
      for (const request of requests) {
        expect(request.headers['Content-Encoding']).toBeUndefined()
        expect(typeof request.body).toBe('string')
      }
      expect(pluginGzip).not.toHaveBeenCalled()
    })

    it('sends uncompressed with a CompressionStream polyfill', async () => {
      ;(globalThis as any).CompressionStream = originalCompressionStream
      try {
        const client = await newPostHog()

        client.capture('signed_up', { large: LARGE })
        await client.flush()

        const request = requests.find((r) => r.path === ANALYTICS_PATH)!
        expect(request.headers['Content-Encoding']).toBeUndefined()
        expect(typeof request.body).toBe('string')
      } finally {
        delete (globalThis as any).CompressionStream
      }
    })

    // Gzip is never available here, so this fails if the hint is not limited to iOS.
    it('does not log the plugin hint in debug mode', async () => {
      const client = await newPostHog()
      const info = vi.spyOn((client as any)._logger, 'info').mockImplementation(() => {})

      client.debug(true)

      expect(info.mock.calls.some(([message]) => String(message).includes('sent uncompressed'))).toBe(false)
    })
  })

  it('sends uncompressed when the plugin cannot gzip', async () => {
    pluginGzip.mockResolvedValue(null)
    const client = await newPostHog()

    client.captureAi('$ai_generation')
    await client.flush()

    expect(requests).toHaveLength(1)
    expect(requests[0].headers['Content-Encoding']).toBeUndefined()
    expect(decoded(requests[0].body).batch[0].event).toBe('$ai_generation')
  })

  it.each([
    ['disableCompression', { disableCompression: true }, ANALYTICS_PATH, 'signed_up'],
    ["captureAiCompression 'none'", { captureAiCompression: 'none' as const }, AI_PATH, '$ai_generation'],
  ])('leaves bodies uncompressed with %s', async (_name, options, path, event) => {
    const client = await newPostHog(options)

    if (path === AI_PATH) {
      client.captureAi(event)
    } else {
      client.capture(event)
    }
    await client.flush()

    const request = requests.find((r) => r.path === path)!
    expect(typeof request.body).toBe('string')
    expect(request.headers['Content-Encoding']).toBeUndefined()
  })

  it('sends no AI request once shutdown() times out while the plugin is still gzipping', async () => {
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    pluginGzip.mockImplementation(async (payload) => {
      await new Promise((resolve) => setTimeout(resolve, 150))
      return gzipSync(payload).toString('base64')
    })
    const client = await newPostHog()

    try {
      client.captureAi('$ai_generation', { large: LARGE })
      await client.shutdown(30)
      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(requests.filter((r) => r.path === AI_PATH)).toHaveLength(0)
    } finally {
      posthog = undefined
      logs.mockRestore()
    }
  })

  it('sends no analytics request once shutdown() times out while the plugin is still gzipping', async () => {
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    let finishGzip: () => void = () => {}
    const gzipHeld = new Promise<void>((resolve) => (finishGzip = resolve))
    pluginGzip.mockImplementation(async (payload) => {
      await gzipHeld
      return gzipSync(payload).toString('base64')
    })
    const client = await newPostHog()
    vi.spyOn((client as any)._logger, 'critical').mockImplementation(() => {})

    try {
      client.capture('signed_up', { large: LARGE })
      await client.shutdown(30)
      finishGzip()
      await new Promise((resolve) => setTimeout(resolve, 100))

      expect(requests.filter((r) => r.path === ANALYTICS_PATH)).toHaveLength(0)
    } finally {
      posthog = undefined
      logs.mockRestore()
    }
  })

  it('sends analytics uncompressed when the plugin is still gzipping at requestTimeout', async () => {
    pluginGzip.mockImplementation(() => new Promise(() => {}))
    const client = await newPostHog({ requestTimeout: 50 })

    client.capture('signed_up', { large: LARGE })
    await client.flush()

    const request = requests.find((r) => r.path === ANALYTICS_PATH)!
    expect(request.headers['Content-Encoding']).toBeUndefined()
    expect(decoded(request.body).batch[0].event).toBe('signed_up')
  })

  it('decodes base64 of every length', () => {
    for (let length = 0; length < 64; length++) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + length) & 255)
      expect(Array.from(base64ToBytes(Buffer.from(bytes).toString('base64')))).toEqual(Array.from(bytes))
    }
  })
})
