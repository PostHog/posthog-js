import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  BODY_TOO_LARGE_MARKER,
  bodyTooLargeMarker,
  DEFAULT_PAYLOAD_HOST_DENY_LIST,
  EVENT_STREAM_CONTENT_TYPE,
  hasDisallowedControlCharacters,
  HEADER_DENY_LIST,
  HEADER_DENY_SUBSTRINGS,
  hostDenyListMarker,
  isBodyTooLargeMarker,
  isDeniedHeader,
  isHostDenyListMarker,
  isHostOnDenyList,
  isNeverRecordBodyContentType,
  MAX_PAYLOAD_SIZE_BYTES,
  MOBILE_HEADER_DENY_LIST,
  MOBILE_HEADER_DENY_SUBSTRINGS,
  MOBILE_NEVER_RECORD_BODY_CONTENT_TYPES,
  MOBILE_PROTOBUF_BODY_CONTENT_TYPES,
  NEVER_RECORD_BODY_CONTENT_TYPES,
  PAYLOAD_CONTENT_DENY_LIST,
  REDACTED_HEADER_VALUE,
  redactDeniedHeaders,
  scrubPayload,
  stripUrlCredentials,
  stripUrlCredentialsAndFragment,
} from './network-privacy'

describe('replay/network-privacy', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  describe('header deny lists and redaction', () => {
    it('exports the canonical browser and mobile header deny lists', () => {
      expect(HEADER_DENY_LIST).toHaveLength(12)
      expect(new Set(HEADER_DENY_LIST).size).toBe(12)
      expect(HEADER_DENY_SUBSTRINGS).toHaveLength(13)
      expect(MOBILE_HEADER_DENY_LIST).toHaveLength(13)
      expect(MOBILE_HEADER_DENY_LIST).toContain('location')
      expect(MOBILE_HEADER_DENY_SUBSTRINGS).toHaveLength(15)
      expect(MOBILE_HEADER_DENY_SUBSTRINGS).toEqual(expect.arrayContaining(['appcheck', 'jwt']))
    })

    it.each(HEADER_DENY_LIST)('denies exact browser header %s case-insensitively', (header) => {
      expect(isDeniedHeader(header)).toBe(true)
      expect(isDeniedHeader(header.toUpperCase())).toBe(true)
    })

    it.each(HEADER_DENY_SUBSTRINGS)('denies custom headers containing browser substring %s', (sub) => {
      expect(isDeniedHeader(`X-Custom-${sub}-Header`)).toBe(true)
      expect(isDeniedHeader(`X-CUSTOM-${sub.toUpperCase()}-HEADER`)).toBe(true)
    })

    it('keeps browser defaults unchanged for mobile-only headers', () => {
      expect(isDeniedHeader('Location')).toBe(false)
      expect(isDeniedHeader('X-Firebase-AppCheck')).toBe(false)
      expect(isDeniedHeader('X-JWT')).toBe(false)
      expect(isDeniedHeader('X-JWT-Assertion')).toBe(false)
    })

    it('denies mobile-specific headers without over-redacting location variants', () => {
      const mobileOpts = {
        denyList: MOBILE_HEADER_DENY_LIST,
        denySubstrings: MOBILE_HEADER_DENY_SUBSTRINGS,
      }

      expect(isDeniedHeader('Location', mobileOpts)).toBe(true)
      expect(isDeniedHeader('LOCATION', mobileOpts)).toBe(true)
      expect(isDeniedHeader('X-Firebase-AppCheck', mobileOpts)).toBe(true)
      expect(isDeniedHeader('X-JWT', mobileOpts)).toBe(true)
      expect(isDeniedHeader('X-JWT-Assertion', mobileOpts)).toBe(true)
      // Location variants stay unredacted unless they also contain a sensitive substring
      expect(isDeniedHeader('Content-Location', mobileOpts)).toBe(false)
      expect(isDeniedHeader('X-User-Location', mobileOpts)).toBe(false)
      expect(isDeniedHeader('X-Geo-Location', mobileOpts)).toBe(false)
      expect(isDeniedHeader('X-Session-Location', mobileOpts)).toBe(true)
    })

    it('supports extraDenyList and extraDenySubstrings on top of browser defaults', () => {
      const opts = { extraDenyList: ['Location'], extraDenySubstrings: ['AppCheck', 'JWT'] }
      expect(isDeniedHeader('location', opts)).toBe(true)
      expect(isDeniedHeader('x-firebase-appcheck', opts)).toBe(true)
      expect(isDeniedHeader('x-jwt-assertion', opts)).toBe(true)
      expect(isDeniedHeader('authorization', opts)).toBe(true)
      expect(isDeniedHeader('content-location', opts)).toBe(false)
    })

    it('ignores empty string entries in custom denySubstrings', () => {
      expect(isDeniedHeader('content-type', { denySubstrings: [''] })).toBe(false)
      expect(isDeniedHeader('content-type', { extraDenySubstrings: [''] })).toBe(false)
    })

    it('redacts denied headers, lowercases names, joins multi-values, and collapses sensitive duplicates', () => {
      const input = {
        Authorization: 'Bearer 123',
        AuThOrIzAtIoN: '   ',
        'Set-Cookie': ['a=1', 'b=2'],
        'Content-Type': 'application/json',
        Vary: ['Accept-Encoding', 'Origin'],
        'X-Custom': 'first',
        'x-custom': 'second',
        'X-Empty-Secret': '',
      }
      const snapshot = { ...input }

      const cleaned = redactDeniedHeaders(input)

      expect(input).toEqual(snapshot)
      expect(cleaned).toEqual({
        authorization: REDACTED_HEADER_VALUE,
        'set-cookie': REDACTED_HEADER_VALUE,
        'content-type': 'application/json',
        vary: 'Accept-Encoding, Origin',
        'x-custom': 'first, second',
        'x-empty-secret': REDACTED_HEADER_VALUE,
      })
    })

    it('supports preserving original key casing when lowercaseKeys is false', () => {
      expect(
        redactDeniedHeaders({ AuThOrIzAtIoN: 'Bearer 1', 'Content-Type': 'application/json' }, { lowercaseKeys: false })
      ).toEqual({
        AuThOrIzAtIoN: 'redacted',
        'Content-Type': 'application/json',
      })
    })

    it('handles nullish, empty, non-record, and prototype-named headers safely', () => {
      expect(redactDeniedHeaders(undefined)).toBeUndefined()
      expect(redactDeniedHeaders(null)).toBeUndefined()
      expect(
        redactDeniedHeaders([['authorization', 'Bearer abc']] as unknown as Record<string, string>)
      ).toBeUndefined()
      expect(redactDeniedHeaders('secret' as unknown as Record<string, string>)).toBeUndefined()
      expect(redactDeniedHeaders({})).toEqual({})

      const cleaned = redactDeniedHeaders({ constructor: 'val', toString: 'ok' })
      expect(cleaned).toEqual({ constructor: 'val', tostring: 'ok' })

      const protoInput = JSON.parse('{"__proto__":"a","__PROTO__":"b"}') as Record<string, string>
      const protoCleaned = redactDeniedHeaders(protoInput)
      expect(Object.getPrototypeOf(protoCleaned)).toBe(Object.prototype)
      expect(Object.prototype.hasOwnProperty.call(protoCleaned, '__proto__')).toBe(true)
      expect(protoCleaned?.['__proto__']).toBe('a, b')
    })
  })

  describe('host deny list', () => {
    it('contains all 16 default host suffixes', () => {
      expect(DEFAULT_PAYLOAD_HOST_DENY_LIST).toHaveLength(16)
      expect(DEFAULT_PAYLOAD_HOST_DENY_LIST).toEqual([
        '.lr-ingest.io',
        '.ingest.sentry.io',
        '.clarity.ms',
        'google-analytics.com',
        'analytics.google.com',
        'nr-data.net',
        'datadoghq.com',
        'datadoghq.eu',
        'ddog-gov.com',
        'segment.io',
        'rudderstack.com',
        'amplitude.com',
        'mixpanel.com',
        'hotjar.com',
        'hotjar.io',
        'fullstory.com',
      ])
    })

    it.each(DEFAULT_PAYLOAD_HOST_DENY_LIST)('denies requests to host suffix %s', (entry) => {
      const host = entry.startsWith('.') ? `sub${entry}` : `api.${entry}`
      expect(isHostOnDenyList(`https://${host.toUpperCase()}/v1/collect`)).toEqual({
        hostname: host,
        isHostDenied: true,
      })
    })

    it('handles leading-dot entries, non-denied hosts, schemeless strings, and object URL inputs', () => {
      expect(isHostOnDenyList('https://lr-ingest.io/v1')).toEqual({
        hostname: 'lr-ingest.io',
        isHostDenied: false,
      })
      expect(isHostOnDenyList('https://api.example.com/v1')).toEqual({
        hostname: 'api.example.com',
        isHostDenied: false,
      })
      expect(isHostOnDenyList('google.com', ['.google.com'])).toEqual({
        hostname: null,
        isHostDenied: false,
      })
      expect(isHostOnDenyList({ url: 'https://API.SEGMENT.IO/v1/batch' })).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(isHostOnDenyList({ hostname: 'API.SEGMENT.IO' })).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(isHostOnDenyList(new URL('https://API.SEGMENT.IO/v1/batch'))).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(isHostOnDenyList(new URL('mailto:ada@segment.io'))).toEqual({
        hostname: null,
        isHostDenied: false,
      })
      expect(isHostOnDenyList({ href: 'https://api.segment.io/v1/batch' } as unknown as { hostname: string })).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(isHostOnDenyList('https://api.segment.io/v1', [])).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: false,
      })
      expect(isHostOnDenyList('https://api.example.com/v1', [''])).toEqual({
        hostname: 'api.example.com',
        isHostDenied: false,
      })
    })

    it('extracts hostnames cleanly on runtimes without global URL', async () => {
      vi.stubGlobal('URL', undefined)
      vi.resetModules()

      const mod = await import('./network-privacy')
      expect(mod.isHostOnDenyList('https://user:pass@API.SEGMENT.IO:8443/v1/batch?x=1#frag')).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('https://[::1]:8080/items', ['[::1]'])).toEqual({
        hostname: '[::1]',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('file://api.segment.io\\path')).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('google.com', ['.google.com'])).toEqual({
        hostname: null,
        isHostDenied: false,
      })
    })

    it('handles whitespace-padded and special-scheme URLs with global URL and without global URL', async () => {
      const cases = [
        ' https://api.segment.io/v1/t',
        '\thttps://api.segment.io/v1/t',
        '\n  https://api.segment.io/v1/t',
        'https:/api.segment.io/v1/t',
        'https:api.segment.io/v1/t',
        'https:\\\\api.segment.io\\v1\\t',
        'https:///api.segment.io/v1/t',
        'ht\ntps://user:pw@api.seg\nment.io/v1/t',
        'ht\ttps://api.seg\rment.io:\n8443/v1/t',
        'ftp://user:pw@api.segment.io/v1/t',
      ]

      for (const rawUrl of cases) {
        expect(isHostOnDenyList(rawUrl)).toEqual({ hostname: 'api.segment.io', isHostDenied: true })
      }
      expect(isHostOnDenyList('ht\ntps://user:pw@\t[::1\n]:80\r80/items', ['[::1]'])).toEqual({
        hostname: '[::1]',
        isHostDenied: true,
      })
      expect(isHostOnDenyList('https://[]/x', ['[]'])).toEqual({ hostname: null, isHostDenied: false })
      expect(isHostOnDenyList('https://[::1]segment.io/x')).toEqual({ hostname: null, isHostDenied: false })

      vi.stubGlobal('URL', undefined)
      vi.resetModules()
      const mod = await import('./network-privacy')
      for (const rawUrl of cases) {
        expect(mod.isHostOnDenyList(rawUrl)).toEqual({ hostname: 'api.segment.io', isHostDenied: true })
      }
      expect(mod.isHostOnDenyList('ht\ntps://user:pw@\t[::1\n]:80\r80/items', ['[::1]'])).toEqual({
        hostname: '[::1]',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('https://[]/x', ['[]'])).toEqual({ hostname: null, isHostDenied: false })
      expect(mod.isHostOnDenyList('https://[::1]segment.io/x')).toEqual({ hostname: null, isHostDenied: false })
    })

    it('falls back cleanly and caches the URL probe on React Native URL implementations where hostname throws', async () => {
      let ctorCalls = 0
      class ReactNativeURL {
        readonly href: string
        constructor(rawUrl: string) {
          ctorCalls++
          this.href = rawUrl
        }
        get hostname(): string {
          throw new Error('URL.hostname is not implemented')
        }
      }

      vi.stubGlobal('URL', ReactNativeURL)
      vi.resetModules()
      const mod = await import('./network-privacy')

      expect(mod.isHostOnDenyList('https://api.segment.io/v1/batch')).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('https://api.mixpanel.com/track')).toEqual({
        hostname: 'api.mixpanel.com',
        isHostDenied: true,
      })
      expect(ctorCalls).toBe(1)
      expect(mod.isHostOnDenyList(new ReactNativeURL('https://api.segment.io/v1/batch'))).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('google.com', ['.google.com'])).toEqual({
        hostname: null,
        isHostDenied: false,
      })
    })

    it('falls back cleanly and caches the URL probe on React Native regex URL.hostname implementations', async () => {
      let ctorCalls = 0
      class ReactNativeRegexURL {
        private readonly _url: string
        constructor(rawUrl: string) {
          ctorCalls++
          this._url = rawUrl
        }
        get href(): string {
          return this._url
        }
        get hostname(): string {
          const match = this._url.match(/^https?:\/\/(?:[^@]+@)?([^:/?#]+)/)
          return match ? match[1] : ''
        }
      }

      vi.stubGlobal('URL', ReactNativeRegexURL)
      vi.resetModules()
      const mod = await import('./network-privacy')

      expect(mod.isHostOnDenyList('https://api.segment.io/users/ada@example.com')).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('https://api.segment.io/v1/batch?email=ada@example.com')).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList('HTTPS://api.segment.io/v1/batch')).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(ctorCalls).toBe(1)
      expect(mod.isHostOnDenyList(new ReactNativeRegexURL('https://api.segment.io/users/ada@example.com'))).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList(new ReactNativeRegexURL('HTTPS://api.segment.io/v1/batch'))).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(mod.isHostOnDenyList(new ReactNativeRegexURL('https://[::1/x'), ['['])).toEqual({
        hostname: null,
        isHostDenied: false,
      })
      expect(mod.isHostOnDenyList({ hostname: 'API.SEGMENT.IO' })).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
    })

    it('never throws on primitive URLs, throwing getters, or malformed deny-list entries', () => {
      expect(isHostOnDenyList(123 as unknown as string)).toEqual({ hostname: null, isHostDenied: false })
      expect(isHostOnDenyList(true as unknown as string)).toEqual({ hostname: null, isHostDenied: false })
      expect(
        isHostOnDenyList({
          get url(): string {
            throw new Error('boom')
          },
        })
      ).toEqual({ hostname: null, isHostDenied: false })
      expect(
        isHostOnDenyList({
          get href(): string {
            throw new Error('boom')
          },
        } as unknown as { hostname: string })
      ).toEqual({ hostname: null, isHostDenied: false })
      expect(
        isHostOnDenyList('https://api.segment.io/v1', [null, undefined, 123, 'segment.io'] as unknown as string[])
      ).toEqual({
        hostname: 'api.segment.io',
        isHostDenied: true,
      })
      expect(isHostOnDenyList('https://api.example.com/v1', [null, undefined, 123] as unknown as string[])).toEqual({
        hostname: 'api.example.com',
        isHostDenied: false,
      })
    })

    it('formats and validates host deny markers, including IPv6 literals', () => {
      expect(hostDenyListMarker('API.SEGMENT.IO')).toBe('api.segment.io is in deny list')
      expect(isHostDenyListMarker('auth.segment.io is in deny list')).toBe(true)
      expect(isHostDenyListMarker('o123.ingest.sentry.io is in deny list')).toBe(true)
      expect(isHostDenyListMarker(hostDenyListMarker('[::1]'), ['[::1]'])).toBe(true)
      expect(isHostDenyListMarker('password.example.com is in deny list')).toBe(false)
      expect(isHostDenyListMarker('{"password":"x"} is in deny list')).toBe(false)
      expect(isHostDenyListMarker('{"password":"x"}segment.io is in deny list')).toBe(false)
      expect(isHostDenyListMarker('api.segment.io is in deny list', null as unknown as string[])).toBe(false)
      expect(isHostDenyListMarker('api.segment.io is in deny list', 'segment.io' as unknown as string[])).toBe(false)
    })
  })

  describe('content types and control characters', () => {
    it('exports 8 binary types, 7 mobile protobuf/gRPC types, and event-stream', () => {
      expect(NEVER_RECORD_BODY_CONTENT_TYPES).toHaveLength(8)
      expect(MOBILE_PROTOBUF_BODY_CONTENT_TYPES).toHaveLength(7)
      expect(MOBILE_NEVER_RECORD_BODY_CONTENT_TYPES).toHaveLength(15)
      expect(EVENT_STREAM_CONTENT_TYPE).toBe('text/event-stream')
    })

    it.each([
      'image/png',
      'IMAGE/JPEG',
      'video/mp4',
      'audio/mpeg',
      'font/woff2',
      'application/octet-stream',
      'application/pdf',
      'application/zip',
      'application/wasm',
    ])('excludes binary content type %s on both browser and mobile', (ct) => {
      expect(isNeverRecordBodyContentType(ct)).toBe(true)
      expect(isNeverRecordBodyContentType(ct, { mobile: true, direction: 'request' })).toBe(true)
      expect(isNeverRecordBodyContentType(ct, { mobile: true, direction: 'response' })).toBe(true)
    })

    it.each([
      'application/proto',
      'application/connect+proto',
      'application/x-protobuf',
      'application/protobuf; charset=utf-8',
      'application/x-google-protobuf',
      'application/vnd.google.protobuf',
      'application/grpc',
      'application/grpc+proto',
      'application/grpc-web',
      'APPLICATION/GRPC',
    ])('excludes protobuf/ConnectRPC/gRPC content type %s on mobile only', (ct) => {
      expect(isNeverRecordBodyContentType(ct)).toBe(false)
      expect(isNeverRecordBodyContentType(ct, { mobile: true, direction: 'request' })).toBe(true)
      expect(isNeverRecordBodyContentType(ct, { mobile: true, direction: 'response' })).toBe(true)
    })

    it('excludes text/event-stream for mobile responses only', () => {
      const sse = 'text/event-stream; charset=utf-8'
      expect(isNeverRecordBodyContentType(sse)).toBe(false)
      expect(isNeverRecordBodyContentType(sse, { mobile: true, direction: 'request' })).toBe(false)
      expect(isNeverRecordBodyContentType(sse, { mobile: true, direction: 'response' })).toBe(true)
      expect(isNeverRecordBodyContentType(sse, { mobile: true })).toBe(true)
    })

    it('allows text/JSON and nullish content types', () => {
      expect(isNeverRecordBodyContentType('application/json; charset=utf-8', { mobile: true })).toBe(false)
      expect(isNeverRecordBodyContentType('text/plain', { mobile: true })).toBe(false)
      expect(isNeverRecordBodyContentType(undefined, { mobile: true })).toBe(false)
      expect(isNeverRecordBodyContentType(null, { mobile: true })).toBe(false)
      expect(isNeverRecordBodyContentType('', { mobile: true })).toBe(false)
    })

    it('rejects every disallowed ASCII control character and allows whitespace/printable/UTF-8', () => {
      for (let code = 0; code <= 0x7f; code++) {
        const char = String.fromCharCode(code)
        const expectedDisallowed =
          code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || code === 0x7f
        expect(hasDisallowedControlCharacters(`prefix${char}suffix`)).toBe(expectedDisallowed)
      }

      // Spec scenarios: pretty-printed JSON with \r, \n, \t, UTF-8 vs unlabelled 2-field protobuf
      expect(hasDisallowedControlCharacters('{\r\n\t"note": "café 🦔"\n}')).toBe(false)
      expect(hasDisallowedControlCharacters('\x0a\x0fada@example.com\x12\x15hunter2-correct-horse')).toBe(true)
      expect(hasDisallowedControlCharacters('')).toBe(false)
    })
  })

  describe('size cap and markers', () => {
    it('exports the canonical size limit and markers', () => {
      expect(MAX_PAYLOAD_SIZE_BYTES).toBe(1_000_000)
      expect(BODY_TOO_LARGE_MARKER).toBe('[SessionReplay] Body too large to record (> 1000000 bytes)')
      expect(bodyTooLargeMarker()).toBe(BODY_TOO_LARGE_MARKER)
      expect(bodyTooLargeMarker(500)).toBe('[SessionReplay] Body too large to record (> 500 bytes)')
      expect(isBodyTooLargeMarker(BODY_TOO_LARGE_MARKER)).toBe(true)
      expect(isBodyTooLargeMarker('other')).toBe(false)
    })
  })

  describe('URL credential and fragment stripping', () => {
    it.each([
      [
        'user:password@ and fragment',
        'https://ada:pw123@api.example.com/v1/items?page=2#frag-secret',
        'https://api.example.com/v1/items?page=2',
      ],
      [
        'user:password@ without fragment',
        'https://user:secret@api.example.com/items?page=2',
        'https://api.example.com/items?page=2',
      ],
      ['user@ without password', 'https://TOKEN@api.example.com/items', 'https://api.example.com/items'],
      [':password@ without username', 'https://:secret@api.example.com/items', 'https://api.example.com/items'],
      ['bare @ in authority', 'https://@api.example.com/items', 'https://api.example.com/items'],
      ['@ inside password', 'https://ada@corp.com:p@ss@api.example.com/items', 'https://api.example.com/items'],
      [
        'port preserved',
        'https://user:pass@api.example.com:8443/items?a=1#frag',
        'https://api.example.com:8443/items?a=1',
      ],
      ['IPv6 host preserved', 'https://user:pass@[::1]:8080/items#frag', 'https://[::1]:8080/items'],
      ['no path before query', 'https://user:pass@api.example.com?page=2#frag', 'https://api.example.com?page=2'],
      ['no trailing slash added', 'https://user:pass@api.example.com', 'https://api.example.com'],
      [
        'fragment only',
        'https://api.example.com/items?page=2#access_token=secret',
        'https://api.example.com/items?page=2',
      ],
      [
        '@ in path and query kept',
        'https://api.example.com/users/ada@example.com?to=bob@example.com#frag@1',
        'https://api.example.com/users/ada@example.com?to=bob@example.com',
      ],
      ['plain URL unchanged', 'https://api.example.com/items?page=2', 'https://api.example.com/items?page=2'],
      [
        'leading whitespace with credentials',
        ' https://user:secret@api.example.com/v1#frag',
        ' https://api.example.com/v1',
      ],
      ['tab-prefixed with credentials', '\thttps://user:secret@api.example.com/v1', '\thttps://api.example.com/v1'],
      ['single-slash https:/ with credentials', 'https:/user:secret@api.example.com/v1', 'https:/api.example.com/v1'],
      ['slashless https: with credentials', 'https:user:secret@api.example.com/v1', 'https:api.example.com/v1'],
      [
        'backslash https:\\\\ with credentials',
        'https:\\\\user:secret@api.example.com\\v1',
        'https:\\\\api.example.com\\v1',
      ],
      ['triple-slash https:/// with credentials', 'https:///user:pw@api.example.com/v1', 'https:///api.example.com/v1'],
      [
        'tab-embedded special-scheme with credentials',
        'https:\t//user:pw@api.example.com/v1',
        'https:\t//api.example.com/v1',
      ],
      ['protocol-relative with credentials', '//user:pw@api.example.com/v1#frag', '//api.example.com/v1'],
      [
        'newline-embedded scheme with credentials',
        'ht\ntps://user:pass@api.example.com/v1#x',
        'ht\ntps://api.example.com/v1',
      ],
      [
        'tab-embedded scheme with credentials',
        'ht\ttps://user:pass@api.example.com/v1#x',
        'ht\ttps://api.example.com/v1',
      ],
      [
        'carriage-return before scheme colon with credentials',
        'https\r://user:pass@api.example.com/v1#x',
        'https\r://api.example.com/v1',
      ],
      [
        'ftp scheme with credentials and fragment',
        'ftp://user:pass@files.example.com/a#b',
        'ftp://files.example.com/a',
      ],
      [
        'ftp backslash special-scheme with credentials',
        'ftp:\\\\user:pass@files.example.com\\a#b',
        'ftp:\\\\files.example.com\\a',
      ],
      [
        'non-special scheme with WHATWG-ignored whitespace around ://',
        'custom\n:\t/\r/user:pass@api.example.com/v1#x',
        'custom\n:\t/\r/api.example.com/v1',
      ],
      [
        'non-special scheme with backslash inside userinfo',
        'custom://user:p\\ass@api.example.com/v1#x',
        'custom://api.example.com/v1',
      ],
      ['tab-split protocol-relative with credentials', '/\t/user:pw@api.example.com/v1#frag', '/\t/api.example.com/v1'],
      [
        'triple-slash protocol-relative with credentials',
        '///user:pw@api.example.com/v1#frag',
        '///api.example.com/v1',
      ],
      [
        'slash-backslash protocol-relative with credentials',
        '/\\user:pw@api.example.com/v1#frag',
        '/\\api.example.com/v1',
      ],
      ['relative path with @ preserved', '/users/ada@example.com', '/users/ada@example.com'],
      [
        'relative query with @ preserved and fragment stripped',
        '/v1?email=ada@example.com#secret',
        '/v1?email=ada@example.com',
      ],
      [
        'file URL empty authority keeps @ in path',
        'file:///Users/ada@corp/file.txt#frag',
        'file:///Users/ada@corp/file.txt',
      ],
      [
        'file URL Windows drive backslash path keeps @ in path',
        'file://C:\\Users\\ada@corp\\f.txt#frag',
        'file://C:\\Users\\ada@corp\\f.txt',
      ],
      [
        'file URL host with backslash path keeps @ in path',
        'file://localhost\\Users\\ada@corp\\f.txt#frag',
        'file://localhost\\Users\\ada@corp\\f.txt',
      ],
      ['relative URL fragment stripped', '/v1/items?page=2#secret', '/v1/items?page=2'],
      ['non-authority scheme keeps @', 'mailto:ada@example.com#frag', 'mailto:ada@example.com'],
      ['single-slash opaque scheme keeps @', 'mailto:\t/ada@example.com#frag', 'mailto:\t/ada@example.com'],
      ['empty string', '', ''],
    ])('stripUrlCredentialsAndFragment handles %s', (_label, input, expected) => {
      expect(stripUrlCredentialsAndFragment(input)).toBe(expected)
    })

    it('stripUrlCredentials strips credentials while keeping fragments and path @', () => {
      expect(stripUrlCredentials('https://user:pass@api.example.com/items#a@b')).toBe(
        'https://api.example.com/items#a@b'
      )
      expect(stripUrlCredentials('https://api.example.com/items#user:pass@frag')).toBe(
        'https://api.example.com/items#user:pass@frag'
      )
      expect(stripUrlCredentials('ht\ntps://user:pass@api.example.com/v1#x')).toBe('ht\ntps://api.example.com/v1#x')
    })
  })

  describe('default body scrubber', () => {
    it('checks all 11 keywords in exact precedence order, case-insensitively', () => {
      expect(PAYLOAD_CONTENT_DENY_LIST).toEqual([
        'password',
        'secret',
        'passwd',
        'api_key',
        'apikey',
        'auth',
        'credentials',
        'mysql_pwd',
        'privatekey',
        'private_key',
        'token',
      ])

      for (const keyword of PAYLOAD_CONTENT_DENY_LIST) {
        expect(scrubPayload(`{"field":"${keyword.toUpperCase()}"}`, 'Request')).toBe(
          `[SessionRecording] Request body redacted as might contain: ${keyword}`
        )
        expect(scrubPayload(`{"field":"${keyword}"}`, 'Response')).toBe(
          `[SessionRecording] Response body redacted as might contain: ${keyword}`
        )
      }

      // Earlier keyword wins regardless of position in payload
      expect(scrubPayload('{"token":"a","password":"b"}', 'Request')).toBe(
        '[SessionRecording] Request body redacted as might contain: password'
      )
      expect(scrubPayload('{"accessToken":"abc"}', 'Request')).toBe(
        '[SessionRecording] Request body redacted as might contain: token'
      )
    })

    it('redacts Visa (including 19-digit PANs), Mastercard 2-series (compact and spaced), and US SSNs', () => {
      expect(scrubPayload('{"pan":"2223003122003222"}', 'Request')).toBe('[SessionRecording] Request body redacted')
      expect(scrubPayload('{"pan":"2223 0031 2200 3222"}', 'Response')).toBe(
        '[SessionRecording] Response body redacted'
      )
      expect(scrubPayload('{"pan":"4479667352342682672"}', 'Request')).toBe('[SessionRecording] Request body redacted')
      expect(scrubPayload('{"pan":"4479 6673 5234 2682 672"}', 'Response')).toBe(
        '[SessionRecording] Response body redacted'
      )
      expect(scrubPayload('{"pan":"4479-6673-5234-2682-672"}', 'Request')).toBe(
        '[SessionRecording] Request body redacted'
      )
      expect(scrubPayload('{"pan":"4479667352342682673"}', 'Request')).toBe('{"pan":"4479667352342682673"}')
      expect(scrubPayload('{"note":"card1 4242 4242 4242 4242 3rd floor"}', 'Request')).toBe(
        '[SessionRecording] Request body redacted'
      )
      expect(scrubPayload('{"ssn":"123456789"}', 'Response')).toBe('[SessionRecording] Response body redacted')
    })

    it('keeps timestamps, UUIDs, clean JSON, and nullish bodies untouched', () => {
      expect(scrubPayload('{"createdAt":1760000000008}', 'Request')).toBe('{"createdAt":1760000000008}')
      expect(scrubPayload('{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}', 'Response')).toBe(
        '{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}'
      )
      expect(scrubPayload(null, 'Request')).toBeNull()
      expect(scrubPayload(undefined, 'Response')).toBeUndefined()
    })

    it.each([
      ['a card number in a form body', new URLSearchParams({ pan: '4242 4242 4242 4242' }).toString()],
      ['percent-encoded spaces', 'card=4111%201111%201111%201111'],
      ['non-breaking spaces', 'card=4111%C2%A01111%C2%A01111%C2%A01111'],
      ['JSON in a form body', 'data=%7B%22card%22%3A4111111111111111%7D'],
      ['a form body in a form body', 'data=card%3D4111%2B1111%2B1111%2B1111'],
      ['double-encoded spaces', 'data=card%253D4111%25201111%25201111%25201111'],
      ['an SSN between encoded quotes', 'ssn=%22123-45-6789%22'],
      ['a card number after a line break', JSON.stringify({ note: 'Card:\n4111111111111111' })],
      ['a card number after a tab', JSON.stringify({ note: 'Card:\t4111 1111 1111 1111' })],
      ['a card number after an escaped character', '{"note":"Card\\u00a04111\\u00a01111\\u00a01111\\u00a01111"}'],
      ['JSON in a JSON string', JSON.stringify({ data: JSON.stringify({ note: 'Card:\n4111111111111111' }) })],
      ['an escaped line break in a form body', 'data=%7B%22note%22%3A%22Card%3A%5Cn4111111111111111%22%7D'],
      ['a card number after a full-width colon', `note=${encodeURIComponent('：4242424242424242')}`],
      ['a grouped card number after a curly quote', new URLSearchParams({ note: '“4242 4242 4242 4242' }).toString()],
      ['a card number after a degree sign', 'note=%C2%B04242424242424242'],
      ['an SSN after a degree sign', 'ssn=%C2%B0123-45-6789'],
      ['an SSN after a double-encoded degree sign', 'ssn=%25C2%25B0123-45-6789'],
      ['a card number after a double-encoded colon', 'note=%25EF%25BC%259A4242%252B4242%252B4242%252B4242'],
      ['a card number after a triple-encoded colon', 'note=%2525EF%2525BC%25259A4242424242424242'],
      ['double-encoded non-breaking spaces', 'card=4111%25C2%25A01111%25C2%25A01111%25C2%25A01111'],
      ['triple-encoded non-breaking spaces', 'card=4111%2525C2%2525A01111%2525C2%2525A01111%2525C2%2525A01111'],
      ['single-byte non-breaking spaces', 'card=4111%A01111%A01111%A01111'],
      ['unescaped non-breaking spaces', JSON.stringify({ card: '4111\u00a01111\u00a01111\u00a01111' })],
      ['JSON-escaped plus signs', '{"data":"card=4242\\u002B4242\\u002b4242\\u002B4242"}'],
      ['JSON-escaped plus signs in a form body', 'data=card%3D4242%5Cu002B4242%5Cu002B4242%5Cu002B4242'],
      ['a card number after an encoded percent sign', 'note=100%254242+4242+4242+4242'],
      ['a card number with encoded spaces after an encoded percent sign', 'note=100%254242%204242%204242%204242'],
      ['an SSN after an encoded percent sign', 'ssn=%25123-45-6789'],
      ['an SSN that starts with 25 after an encoded percent sign', 'ssn=%25252-53-1234'],
      ['a grouped card number after a bare percent sign', 'note=100%4242+4242+4242+4242'],
      ['a grouped 15-digit card number after a bare percent sign', 'note=100%3782+822463+10005'],
      ['an SSN after a bare percent sign', 'ssn=%123-45-6789&note=a+b'],
    ])('redacts %s', (_name, body) => {
      expect(scrubPayload(body, 'Request')).toBe('[SessionRecording] Request body redacted')
    })

    const encodeTimes = (text: string, times: number): string =>
      Array.from({ length: times }).reduce<string>((encoded) => encodeURIComponent(encoded), text)

    it.each([
      '4242 4242 4242 4242',
      '4000 0000 0000 0002',
      '2223 0031 2200 3222',
      '2520 0000 0000 0007',
      '2521 0000 0000 0006',
      '2540 0000 0000 0003',
      '2560 0000 0000 0008',
      '5555 5555 5555 4444',
      '6011 1111 1111 1117',
      '3782 822463 10005',
      '123-45-6789',
      '123456789',
    ])('redacts %s after a percent sign that is encoded one to four times', (value) => {
      for (const times of [1, 2, 3, 4]) {
        const body = `note=${encodeTimes(`100%${value}`, times)}`
        expect(scrubPayload(body, 'Request'), body).toBe('[SessionRecording] Request body redacted')
      }
    })

    // The two hex digits of the escape and the number after it have the digits of an SSN or a card number.
    it.each([
      '"1234567"',
      ' 1234567',
      '#1234567',
      '@1234567',
      '\t1234567',
      '\u20001234567',
      '"1-12-2026"',
      '`1234567',
      '#12 1700000015838',
    ])('returns %j as it is when it is encoded two or three times', (value) => {
      for (const times of [2, 3]) {
        const body = `note=${encodeTimes(value, times)}`
        expect(scrubPayload(body, 'Request')).toBe(body)
      }
    })

    it.each([
      ['percent-encoded', 'p%61ssword=x'],
      ['JSON-escaped', '{"p\\u0061ssword":"x"}'],
    ])('finds a %s credential keyword', (_name, body) => {
      expect(scrubPayload(body, 'Request')).toBe('[SessionRecording] Request body redacted as might contain: password')
    })

    it.each([
      'q=100%&x=1+2&y=%zz',
      'time=2026-12-24T20%3A29%3A25%2B00%3A00',
      'id=a2086e30-2564-40d2-b260-074641cd3b89&name=a+b',
      'pan=4111+1111+1111+1112',
      'note=%EF%BC%9A4111111111111112&order=%C2%B01760000000008',
      'note=%25EF%25BC%259A1234567&phone=%252B1+202+555+0143',
      '{"phone":"\\u002B1 202 555 0143","total":"12\u00a0345\u00a0678"}',
      'q=%C2&r=%E2%80&s=%25C2%25',
      JSON.stringify({ path: 'C:\\4111\\1111\\1111\\1111', note: 'a\nb' }),
      '\\'.repeat(3),
    ])('returns %s as it is', (body) => {
      expect(scrubPayload(body, 'Request')).toBe(body)
    })

    // Times out when a pattern backtracks over the whole run.
    it.each(['\\', '%', '%25', '+', '\\u'])('handles a long run of %s', (part) => {
      const body = part.repeat(300_000)
      expect(scrubPayload(body, 'Request')).toBe(body)
    })

    it('preserves host-deny and size-limit markers when preserveMarkers is true', () => {
      expect(scrubPayload('auth.segment.io is in deny list', 'Request', { preserveMarkers: true })).toBe(
        'auth.segment.io is in deny list'
      )
      expect(scrubPayload(BODY_TOO_LARGE_MARKER, 'Response', { preserveMarkers: true })).toBe(BODY_TOO_LARGE_MARKER)

      // Spoofed payloads ending in " is in deny list" must still be scrubbed
      expect(scrubPayload('{"password":"x"} is in deny list', 'Request', { preserveMarkers: true })).toBe(
        '[SessionRecording] Request body redacted as might contain: password'
      )
      expect(scrubPayload('auth.example.com is in deny list', 'Request', { preserveMarkers: true })).toBe(
        '[SessionRecording] Request body redacted as might contain: auth'
      )
      expect(scrubPayload('4242424242424242.segment.io is in deny list', 'Request', { preserveMarkers: true })).toBe(
        '[SessionRecording] Request body redacted'
      )
      expect(scrubPayload('123-45-6789.segment.io is in deny list', 'Response', { preserveMarkers: true })).toBe(
        '[SessionRecording] Response body redacted'
      )
      expect(
        scrubPayload('api.segment.io is in deny list', 'Request', {
          preserveMarkers: true,
          hostDenyList: null as unknown as string[],
        })
      ).toBe('api.segment.io is in deny list')

      // Without preserveMarkers (web default), auth.segment.io marker still hits the keyword rule
      expect(scrubPayload('auth.segment.io is in deny list', 'Request')).toBe(
        '[SessionRecording] Request body redacted as might contain: auth'
      )
    })
  })

  it('uses no regex lookbehind for ES5 and older JSC compatibility', () => {
    const source = readFileSync(join(__dirname, 'network-privacy.ts'), 'utf8')
    expect(source).not.toMatch(/\(\?<[=!]/)
  })
})
