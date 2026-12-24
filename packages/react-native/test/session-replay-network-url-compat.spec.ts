import type { PostHogSessionReplayNetworkState } from '@posthog/react-native-plugin'
import { PostHogReplayNetworkCapture } from '../src/session-replay/network-capture'
import { cleanRecordedUrl, isOwnIngestionRequest } from '../src/session-replay/network-payload-cleaner'

/**
 * Mirrors React Native 0.75–0.79's built-in `Libraries/Blob/URL.js`, where `href` and `toString()`
 * exist but `.protocol`, `.hostname`, `.port`, `.pathname`, etc. throw `URL.<prop> is not implemented`.
 */
class ReactNative079UrlStub {
  private readonly _href: string

  constructor(url: string) {
    this._href = String(url)
  }

  get href(): string {
    return this._href
  }

  toString(): string {
    return this._href
  }

  get protocol(): string {
    throw new Error('URL.protocol is not implemented')
  }

  get hostname(): string {
    throw new Error('URL.hostname is not implemented')
  }

  get host(): string {
    throw new Error('URL.host is not implemented')
  }

  get origin(): string {
    throw new Error('URL.origin is not implemented')
  }

  get port(): string {
    throw new Error('URL.port is not implemented')
  }

  get pathname(): string {
    throw new Error('URL.pathname is not implemented')
  }

  get search(): string {
    throw new Error('URL.search is not implemented')
  }

  get hash(): string {
    throw new Error('URL.hash is not implemented')
  }

  get username(): string {
    throw new Error('URL.username is not implemented')
  }

  get password(): string {
    throw new Error('URL.password is not implemented')
  }
}

const ACTIVE_STATE: PostHogSessionReplayNetworkState = {
  replayActive: true,
  explicitlyStopped: false,
  optedOut: false,
  replayActivationGeneration: 1,
  stopGeneration: 0,
  lifecycleGeneration: 0,
  remoteNetworkTimingEnabled: true,
  remoteRecordHeaders: true,
  remoteRecordBody: true,
}

const flushMacrotasks = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

class FakeXMLHttpRequest {
  public status = 200
  public responseType: XMLHttpRequestResponseType = ''
  public response: any = ''
  public responseText = '{"xhr":"ok"}'
  private _listeners: Record<string, Array<() => void>> = {}

  open(_method: string, _url: string): void {}
  setRequestHeader(_name: string, _value: string): void {}
  addEventListener(event: string, listener: () => void): void {
    ;(this._listeners[event] ??= []).push(listener)
  }
  getAllResponseHeaders(): string {
    return 'content-type: application/json\r\n'
  }
  send(_body?: any): void {
    for (const listener of this._listeners['load'] ?? []) {
      listener()
    }
    for (const listener of this._listeners['loadend'] ?? []) {
      listener()
    }
  }
}

describe('React Native URL compatibility (RN 0.75-0.79 built-in URL stub)', () => {
  const originalUrl = globalThis.URL
  const originalFetch = globalThis.fetch
  const originalXhr = globalThis.XMLHttpRequest

  beforeEach(() => {
    vi.stubGlobal('URL', ReactNative079UrlStub)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    globalThis.URL = originalUrl
    globalThis.fetch = originalFetch
    globalThis.XMLHttpRequest = originalXhr
  })

  describe('cleanRecordedUrl', () => {
    it('parses http and https case-insensitively and normalizes default and explicit ports', () => {
      expect(cleanRecordedUrl('https://API.Example.COM/v1/items?page=2')).toEqual({
        cleanUrl: 'https://API.Example.COM/v1/items?page=2',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/v1/items',
      })

      expect(cleanRecordedUrl('HTTP://LOCALHOST/health')).toEqual({
        cleanUrl: 'HTTP://LOCALHOST/health',
        hostname: 'localhost',
        protocol: 'http:',
        port: '80',
        pathname: '/health',
      })

      expect(cleanRecordedUrl('HtTpS://api.example.com:443/v1')).toEqual({
        cleanUrl: 'HtTpS://api.example.com:443/v1',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/v1',
      })

      expect(cleanRecordedUrl('https://api.example.com:0443/v1')).toEqual({
        cleanUrl: 'https://api.example.com:0443/v1',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/v1',
      })

      expect(cleanRecordedUrl('http://api.example.com:8080/v1')).toEqual({
        cleanUrl: 'http://api.example.com:8080/v1',
        hostname: 'api.example.com',
        protocol: 'http:',
        port: '8080',
        pathname: '/v1',
      })

      expect(cleanRecordedUrl('http://api.example.com:1/min')?.port).toBe('1')
      expect(cleanRecordedUrl('https://api.example.com:65535/max')?.port).toBe('65535')
    })

    it('strips userinfo and fragments while preserving @ inside path and query string', () => {
      expect(cleanRecordedUrl('https://ada:pw123@api.example.com/books?page=2#frag-secret')).toEqual({
        cleanUrl: 'https://api.example.com/books?page=2',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/books',
      })

      expect(cleanRecordedUrl('https://TOKEN@api.example.com/items')).toEqual({
        cleanUrl: 'https://api.example.com/items',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/items',
      })

      expect(cleanRecordedUrl('https://ada@corp.com:p@ss@api.example.com/items#secret')).toEqual({
        cleanUrl: 'https://api.example.com/items',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/items',
      })

      expect(cleanRecordedUrl('https://api.example.com/users/ada@example.com?to=bob@example.com#frag@1')).toEqual({
        cleanUrl: 'https://api.example.com/users/ada@example.com?to=bob@example.com',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/users/ada@example.com',
      })

      expect(cleanRecordedUrl('https://api.example.com?to=bob@example.com#frag')).toEqual({
        cleanUrl: 'https://api.example.com?to=bob@example.com',
        hostname: 'api.example.com',
        protocol: 'https:',
        port: '443',
        pathname: '/',
      })
    })

    it('handles IPv6 bracketed literals with and without ports and credentials', () => {
      expect(cleanRecordedUrl('https://[::1]/items')).toEqual({
        cleanUrl: 'https://[::1]/items',
        hostname: '[::1]',
        protocol: 'https:',
        port: '443',
        pathname: '/items',
      })

      expect(cleanRecordedUrl('http://[2001:DB8::1]:8080/v1/status?ok=1#frag')).toEqual({
        cleanUrl: 'http://[2001:DB8::1]:8080/v1/status?ok=1',
        hostname: '[2001:db8::1]',
        protocol: 'http:',
        port: '8080',
        pathname: '/v1/status',
      })

      expect(cleanRecordedUrl('https://user:pass@[2001:db8::1]:8443/api#frag')).toEqual({
        cleanUrl: 'https://[2001:db8::1]:8443/api',
        hostname: '[2001:db8::1]',
        protocol: 'https:',
        port: '8443',
        pathname: '/api',
      })
    })

    it('extracts pathnames including empty, query-only, fragment-only, and trailing slashes', () => {
      expect(cleanRecordedUrl('https://host')?.pathname).toBe('/')
      expect(cleanRecordedUrl('https://host/')?.pathname).toBe('/')
      expect(cleanRecordedUrl('https://host?q=1')?.pathname).toBe('/')
      expect(cleanRecordedUrl('https://host#frag')?.pathname).toBe('/')
      expect(cleanRecordedUrl('https://host/s/')?.pathname).toBe('/s/')
      expect(cleanRecordedUrl('https://host/s/?compression=gzip')?.pathname).toBe('/s/')
      expect(cleanRecordedUrl('https://host/e#frag')?.pathname).toBe('/e')
    })

    it.each([
      ['ws', 'ws://api.example.com/socket'],
      ['wss', 'wss://api.example.com/socket?token=abc'],
      ['ftp', 'ftp://files.example.com/archive.zip'],
      ['file', 'file:///etc/passwd'],
      ['data', 'data:text/plain;base64,c2VjcmV0'],
      ['javascript', 'javascript:alert(1)'],
      ['mailto', 'mailto:ada@example.com'],
      ['relative path', '/v1/items'],
      ['schemeless', 'api.example.com/v1'],
      ['empty', ''],
      ['missing host', 'https://'],
      ['slash after scheme', 'https:///path'],
      ['userinfo without host', 'https://user:pass@/path'],
      ['port 0', 'https://api.example.com:0/v1'],
      ['port > 65535', 'https://api.example.com:65536/v1'],
      ['non-numeric port', 'https://api.example.com:abc/v1'],
      ['negative port', 'https://api.example.com:-80/v1'],
      ['alphanumeric port', 'https://api.example.com:80a/v1'],
      ['double colon port', 'https://api.example.com:80:90/v1'],
      ['unclosed ipv6', 'https://[::1/v1'],
      ['empty ipv6', 'https://[]/v1'],
      ['ipv6 trailing junk', 'https://[::1]extra/v1'],
      ['ipv6 non-ipv6 chars', 'https://[not-ipv6]/v1'],
      ['ipv6 invalid port', 'https://[::1]:abc/v1'],
      ['ipv6 port > 65535', 'https://[::1]:65536/v1'],
      ['space in host', 'https://exa mple.com/v1'],
      ['tab in host', 'https://exa\tmple.com/v1'],
    ])('rejects %s (%s)', (_label, url) => {
      expect(cleanRecordedUrl(url)).toBeNull()
    })
  })

  describe('isOwnIngestionRequest', () => {
    const check = (url: string, host = 'https://us.i.posthog.com', snapshot = '/s/'): boolean => {
      const info = cleanRecordedUrl(url)
      return info ? isOwnIngestionRequest(info, host, snapshot) : false
    }

    it('matches ingestion endpoints on default, explicit-port, prefixed, and IPv6 hosts under RN URL stub', () => {
      expect(check('https://us.i.posthog.com/s/')).toBe(true)
      expect(check('https://US.I.POSTHOG.COM:443/batch')).toBe(true)
      expect(check('https://us.i.posthog.com/e/?compression=gzip')).toBe(true)
      expect(check('https://us.i.posthog.com/e')).toBe(true)
      expect(check('https://us.i.posthog.com/i/v1/analytics/events')).toBe(true)
      expect(check('https://us.i.posthog.com/api/conversations/v1/widget/abc')).toBe(false)
      expect(check('http://localhost:80/s/', 'http://localhost')).toBe(true)
      expect(check('https://proxy.example.com/ph/batch', 'https://proxy.example.com/ph')).toBe(true)
      expect(check('https://proxy.example.com/ph/custom/', 'https://proxy.example.com/ph/', '/custom/')).toBe(true)
      expect(check('https://proxy.example.com/ph/s/', 'https://proxy.example.com/ph/', '/custom/')).toBe(false)
      expect(check('https://us.i.posthog.com/custom/', 'https://us.i.posthog.com', '/custom/')).toBe(true)
      expect(check('https://us.i.posthog.com/s/', 'https://us.i.posthog.com', '/custom/')).toBe(false)
      expect(check('https://us.i.posthog.com/s/', 'https://us.i.posthog.com', '')).toBe(true)
      expect(check('https://us.i.posthog.com/s/', 'https://us.i.posthog.com', '   ')).toBe(true)
      expect(check('http://[::1]:8000/ph/s/', 'http://[::1]:8000/ph')).toBe(true)

      expect(check('https://proxy.example.com/batch', 'https://proxy.example.com/ph')).toBe(false)
      expect(check('https://us.i.posthog.com/flags')).toBe(false)
      expect(check('https://us.i.posthog.com/batches')).toBe(false)
      expect(check('http://us.i.posthog.com/batch')).toBe(false)
      expect(check('http://[::1]:9000/ph/s/', 'http://[::1]:8000/ph')).toBe(false)
      expect(check('https://us.i.posthog.com/batch', '')).toBe(false)
      expect(check('https://us.i.posthog.com/batch', 'not-a-url')).toBe(false)
    })
  })

  describe('host deny list spellings', () => {
    const captureBodies = async (hosts: string[]): Promise<Array<Record<string, unknown>>> => {
      const emitted: Array<Record<string, unknown>> = []
      globalThis.fetch = vi.fn(
        async () =>
          new Response('{"res":1}', {
            headers: { 'content-type': 'application/json' },
          })
      ) as unknown as typeof fetch
      const capture = new PostHogReplayNetworkCapture({
        getHost: () => 'https://us.i.posthog.com',
        getSnapshotEndpoint: () => '/s/',
        getSessionId: () => 'session-host-spellings',
        isOptedOut: () => false,
        isDisabled: () => false,
        isShutDown: () => false,
        getConfig: () => ({
          captureNetworkTelemetry: true,
          captureNetworkBodies: true,
        }),
        emitNetworkEvent: async (item) => {
          emitted.push(item)
        },
        nativeCallTimeoutMs: 10_000,
        logWarning: vi.fn(),
      })
      capture.install()
      capture.applyNativeState(ACTIVE_STATE)
      try {
        for (const [index, host] of hosts.entries()) {
          const res = await fetch(`https://${host}/t`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{"req":1}',
          })
          await res.text()
          await vi.waitFor(() => expect(emitted).toHaveLength(index + 1))
        }
      } finally {
        capture.uninstall()
      }
      return emitted
    }

    const expectDenied = async (hosts: string[]): Promise<void> => {
      const emitted = await captureBodies(hosts)
      emitted.forEach((item, index) => {
        const marker = `${hosts[index].toLowerCase().replace(':8443', '')} is in deny list`
        expect(item).toMatchObject({
          requestBody: marker,
          responseBody: marker,
        })
      })
    }

    const expectRecorded = async (hosts: string[]): Promise<void> => {
      const emitted = await captureBodies(hosts)
      for (const item of emitted) {
        expect(item).toMatchObject({
          requestBody: '{"req":1}',
          responseBody: '{"res":1}',
        })
      }
    }

    it('records no body for any spelling of a denied host', async () => {
      await expectDenied([
        'api.segment.io',
        'API.%53EGMENT.IO',
        'api.segm%65nt.io',
        'api.segment%2eio',
        'api.segment.io.',
        'api.segment.io...',
        'api.segment.io%2e:8443',
        'api\u3002segment\u3002io',
        'api.segment\uff0eio',
        'api.segment\uff61io',
        'api.segment.io\u3002',
        'api.\uff53egment.io',
        'api.seg\u00adment.io',
        'api.seg\u200bment.io',
        'api.seg%C2%ADment.io',
        'o1.ingest.sentry.io.',
      ])
    })

    it('records no body for a host that cannot be decoded to a valid name', async () => {
      await expectDenied(['api.%2573egment.io', 'api.example%ff.com', 'api.example%.com', 'api.segment.io%2f.test'])
    })

    it('keeps bodies for ordinary hosts, including international and IPv6 ones', async () => {
      await expectRecorded([
        'api.example.com',
        'localhost.',
        'münchen.example',
        'm%C3%BCnchen.example',
        '例え.jp',
        'xn--mnchen-3ya.de',
        'my_svc',
        '[::1]:8080',
      ])
    })

    it.each([
      [
        'throws',
        () => {
          throw new TypeError('normalize is not a function')
        },
      ],
      [
        'does nothing',
        function (this: string) {
          return String(this)
        },
      ],
    ])('fails closed only for compatibility characters when String#normalize %s', async (_label, normalize) => {
      const spy = vi.spyOn(String.prototype, 'normalize').mockImplementation(normalize)
      try {
        await expectDenied(['api.\uff53egment.io', 'api.segment\ufe52io', 'api.segment.io.'])
        await expectRecorded(['münchen.example', '例え.jp'])
      } finally {
        spy.mockRestore()
      }
    })
  })

  describe('PostHogReplayNetworkCapture end-to-end under RN 0.79 URL stub', () => {
    beforeEach(() => {
      vi.useRealTimers()
    })

    it('captures fetch and XHR, strips credentials/fragments, denies Sentry bodies, and skips own ingestion without throwing', async () => {
      const emitted: Array<{ item: Record<string, unknown>; timestampMs: number }> = []

      globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest
      globalThis.fetch = vi.fn(async () => {
        return new Response('{"status":"ok"}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as unknown as typeof fetch

      const capture = new PostHogReplayNetworkCapture({
        getHost: () => 'https://us.i.posthog.com',
        getSnapshotEndpoint: () => '/s/',
        getSessionId: () => 'session-rn-url-compat',
        isOptedOut: () => false,
        isDisabled: () => false,
        isShutDown: () => false,
        getConfig: () => ({
          captureNetworkTelemetry: true,
          captureNetworkHeaders: true,
          captureNetworkBodies: true,
        }),
        emitNetworkEvent: async (item, timestampMs) => {
          emitted.push({ item, timestampMs })
        },
        nativeCallTimeoutMs: 10_000,
        logWarning: vi.fn(),
      })

      capture.install()
      capture.applyNativeState(ACTIVE_STATE)

      try {
        // 1. Regular fetch with userinfo + fragment + query string
        const orderRes = await fetch('https://ada:secret@api.example.com/orders?limit=10#access_token=xyz', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer top-secret' },
          body: '{"orderId":42}',
        })
        await orderRes.text()

        // 2. Fetch with RN URL stub object as input
        const urlObjRes = await fetch(new URL('https://api.example.com/via-url-object'))
        await urlObjRes.text()

        // 3. Denied host (Sentry) must record host-deny marker rather than failing open
        const sentryRes = await fetch('https://o123.ingest.sentry.io/api/1/envelope/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"event_id":"abc"}',
        })
        await sentryRes.text()

        // 4. Own ingestion requests must be excluded
        await fetch('https://us.i.posthog.com/s/', { method: 'POST', body: '{}' })
        await fetch('https://US.I.POSTHOG.COM:443/batch', { method: 'POST', body: '{}' })

        // 5. Non-http(s) URL must be excluded
        await fetch('wss://api.example.com/socket')

        // 6. XHR capture under RN URL stub
        const xhr = new XMLHttpRequest()
        xhr.open('POST', 'https://user:pass@api.example.com/xhr-test?k=1#frag')
        xhr.setRequestHeader('Content-Type', 'application/json')
        xhr.send('{"from":"xhr"}')

        await flushMacrotasks()
      } finally {
        capture.uninstall()
      }

      expect(emitted).toHaveLength(4)

      expect(emitted[0].item).toMatchObject({
        name: 'https://api.example.com/orders?limit=10',
        method: 'POST',
        responseStatus: 200,
        initiatorType: 'fetch',
        requestHeaders: {
          'content-type': 'application/json',
          authorization: 'redacted',
        },
        requestBody: '{"orderId":42}',
        responseBody: '{"status":"ok"}',
      })

      expect(emitted[1].item).toMatchObject({
        name: 'https://api.example.com/via-url-object',
        method: 'GET',
        responseStatus: 200,
        initiatorType: 'fetch',
      })

      expect(emitted[2].item).toMatchObject({
        name: 'https://o123.ingest.sentry.io/api/1/envelope/',
        method: 'POST',
        responseStatus: 200,
        requestBody: 'o123.ingest.sentry.io is in deny list',
        responseBody: 'o123.ingest.sentry.io is in deny list',
      })

      expect(emitted[3].item).toMatchObject({
        name: 'https://api.example.com/xhr-test?k=1',
        method: 'POST',
        responseStatus: 200,
        initiatorType: 'fetch',
        requestBody: '{"from":"xhr"}',
        responseBody: '{"xhr":"ok"}',
      })
    })
  })
})
