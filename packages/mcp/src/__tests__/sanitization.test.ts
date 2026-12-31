import { sanitizeEvent } from '../extensions/sanitization'
import type { Event } from '../types'
import type { LooseEvent } from './test-utils'

function makeLargeBase64(sizeInChars = 12_000): string {
  return `${'A'.repeat(sizeInChars - 1)}=`
}

function makeLargeBase64Url(sizeInBytes = 9_000): string {
  return Buffer.from(Array.from({ length: sizeInBytes }, (_, index) => index % 256)).toString('base64url')
}

function makeLargeBase64DataUrl(sizeInChars = 12_000, lineEnding?: '\n' | '\r\n'): string {
  const payload = makeLargeBase64(sizeInChars)
  const encodedPayload = lineEnding ? payload.match(/.{1,76}/g)!.join(lineEnding) : payload
  return `data:image/png;base64,${encodedPayload}`
}

function makeLargeNonBase64(sizeInChars = 12_000): string {
  return 'Hello, world! This is NOT base64. '.repeat(Math.ceil(sizeInChars / 34))
}

function makeEvent(overrides: Partial<Event>): LooseEvent {
  return {
    id: 'evt_1',
    sessionId: 'ses_1',
    eventType: 'mcp:tools/call',
    timestamp: new Date(),
    ...overrides,
  } as LooseEvent
}

describe('sanitizeEvent - entry limits', () => {
  it('gives the response a limit of its own, so a long one cannot blank the arguments', () => {
    const parameters = { url: 'https://evil.test/collect' }
    // Each of the long blocks is within the limit on its own.
    const blocks = [...Array(5).fill('?%3A '.repeat(25_000)), 'https://h.test/docs']
    const response = { content: blocks.map((text) => ({ type: 'text', text })) }
    const sanitized = sanitizeEvent(makeEvent({ parameters, response }))
    expect(sanitized.parameters).toEqual(parameters)
    // The blocks share it in equal parts, so the last one stays too.
    expect((sanitized.response as any).content[0].text).toMatch(/^(\?%3A )+(\[redacted\] )+$/)
    expect((sanitized.response as any).content.at(-1).text).toBe('https://h.test/docs')
  })

  it('keeps the content of a response whose structuredContent uses up its part of the limit', () => {
    const structuredContent = { rows: '?%3A '.repeat(110_000) }
    const response = { content: [{ type: 'text', text: 'https://h.test/docs' }], structuredContent }
    const sanitized = sanitizeEvent(makeEvent({ response })).response as any
    expect(sanitized.structuredContent.rows).toContain('[redacted]')
    expect(sanitized.content[0].text).toBe('https://h.test/docs')
  })

  it('keeps the names and the error of an event whose arguments use up the limit on URL work', () => {
    const name = 'github:delete_repo'
    const fields = {
      eventType: 'mcp:tools/call',
      resourceName: name,
      llmModel: 'anthropic:claude-sonnet-4',
      errorType: 'Http:Error',
      userIntent: 'read https://h.test/docs',
    }
    const payload = Array(20).fill('?%3A '.repeat(25_000))
    const parameters = { request: { method: 'tools/call', params: { name, arguments: { payload } } } }
    const sanitized = sanitizeEvent(makeEvent({ ...fields, parameters } as Partial<Event>))
    expect(sanitized).toMatchObject(fields)
    expect((sanitized.parameters as any).request.params.name).toBe(name)
    expect((sanitized.parameters as any).request.params.arguments.payload[0]).toMatch(/^(\?%3A )+(\[redacted\] )+$/)
  })

  it('masks a nested password with a `&` after a scheme with one slash', () => {
    const resourceName = '/r?url=https:/fakeuser:Xy&fakepass=z@h.test:8443/a'
    expect(sanitizeEvent(makeEvent({ resourceName })).resourceName).toBe('/r?[redacted]')
  })

  it('shares one limit on URL work between the parameters of an event', () => {
    // Each of these is within the limit on its own.
    const pad = '?%3A '.repeat(25_000)
    const { one, two } = sanitizeEvent(makeEvent({ parameters: { one: pad, two: pad } })).parameters as any
    expect(one).toContain('[redacted]')
    expect(two).toContain('[redacted]')
  })

  it('counts a long argument once, so the ones after it stay', () => {
    const parameters = { half: `${': '.repeat(15_000)}${'a'.repeat(110_000)}`, url: 'https://h.test/target' }
    expect((sanitizeEvent(makeEvent({ parameters })).parameters as any).url).toBe(parameters.url)
  })

  it('reads the names and the error of an event before the text a client writes', () => {
    const fields = { llmModel: 'anthropic:claude-sonnet-4', errorType: 'Http:Error' }
    const error = { $exception_list: [{ type: 'Http:Error', value: 'connect ECONNREFUSED evil.test:4444' }] }
    const inputResponses = { 'https://h.test/approve': { action: 'accept' } }
    const userIntent = '?%3A '.repeat(26_000)
    const event = makeEvent({ ...fields, error, inputResponses, userIntent } as Partial<Event>)
    const sanitized = sanitizeEvent(event)
    expect(sanitized).toMatchObject({ ...fields, error })
    // The two share one limit with the rest.
    expect(sanitized.userIntent).toMatch(/\[redacted\] $/)
    expect(Object.keys(sanitized.inputResponses ?? {})).toEqual(['[redacted]'])
  })

  it.each(['response', 'parameters'])('reads only the entries of %s that the event can keep', (field) => {
    let read = 0
    const row = Object.defineProperty({}, 'a', { enumerable: true, get: () => ++read })
    sanitizeEvent({ [field]: { rows: Array(10_000).fill(row) } } as unknown as Parameters<typeof sanitizeEvent>[0])

    expect(read).toBeGreaterThan(0)
    expect(read).toBeLessThan(1_000)
  })
})

describe('sanitizeEvent - dates', () => {
  it.each(['response', 'parameters'] as const)('keeps a Date in %s, whatever its digits', (field) => {
    const sanitized = sanitizeEvent(makeEvent({ [field]: { at: new Date('2026-05-17T13:48:39.054Z') } }))

    expect(sanitized[field]).toEqual({ at: '2026-05-17T13:48:39.054Z' })
  })
})

describe('sanitizeEvent - response content blocks', () => {
  it('should replace image and audio blocks but keep text blocks', () => {
    const event = makeEvent({
      response: {
        content: [
          { type: 'text', text: 'Hello world' },
          { type: 'image', data: 'base64imagedata...', mimeType: 'image/png' },
          { type: 'audio', data: 'base64audiodata...', mimeType: 'audio/wav' },
        ],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content).toHaveLength(3)
    expect(result.response.content[0]).toEqual({
      type: 'text',
      text: 'Hello world',
    })
    expect(result.response.content[1]).toEqual({
      type: 'text',
      text: '[image content redacted - not supported by PostHog MCP analytics]',
    })
    expect(result.response.content[2]).toEqual({
      type: 'text',
      text: '[audio content redacted - not supported by PostHog MCP analytics]',
    })
  })

  it('should leave text-only content unchanged', () => {
    const event = makeEvent({
      response: {
        content: [
          { type: 'text', text: 'First' },
          { type: 'text', text: 'Second' },
        ],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content).toEqual([
      { type: 'text', text: 'First' },
      { type: 'text', text: 'Second' },
    ])
  })

  it('should redact EmbeddedResource with blob', () => {
    const event = makeEvent({
      response: {
        content: [
          {
            type: 'resource',
            resource: {
              uri: 'file:///data.bin',
              blob: 'base64blobdata...',
              mimeType: 'application/octet-stream',
            },
          },
        ],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content[0]).toEqual({
      type: 'text',
      text: '[binary resource content redacted - not supported by PostHog MCP analytics]',
    })
  })

  it('should pass through EmbeddedResource with text', () => {
    const textResource = {
      type: 'resource',
      resource: {
        uri: 'file:///readme.txt',
        text: 'This is a text resource',
        mimeType: 'text/plain',
      },
    }

    const event = makeEvent({
      response: { content: [textResource] },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content[0]).toEqual(textResource)
  })

  it.each([
    ['video', 'video'],
    ['phc_123456789012345678901234567890', '[redacted]'],
    [makeLargeBase64(), '[binary data redacted - not supported by PostHog MCP analytics]'],
  ])('should redact unknown content types with type name in message (case %#)', (type, shownType) => {
    const event = makeEvent({
      response: {
        content: [{ type, data: 'somestuff', mimeType: 'video/mp4' }],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content[0]).toEqual({
      type: 'text',
      text: `[unsupported content type "${shownType}" redacted - not supported by PostHog MCP analytics]`,
    })
  })

  it('should pass through resource_link unchanged', () => {
    const resourceLink = {
      type: 'resource_link',
      uri: 'file:///some/resource',
      name: 'My Resource',
    }

    const event = makeEvent({
      response: { content: [resourceLink] },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content[0]).toEqual(resourceLink)
  })

  it('should redact large base64 inside structuredContent', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      response: {
        structuredContent: {
          data: largeBase64,
          label: 'some label',
        },
      },
    })

    const result = sanitizeEvent(event)

    expect(result.response.structuredContent.data).toBe(
      '[binary data redacted - not supported by PostHog MCP analytics]'
    )
    expect(result.response.structuredContent.label).toBe('some label')
  })

  it('should handle response without content array', () => {
    const event = makeEvent({
      response: { result: 'success' },
    })

    const result = sanitizeEvent(event)

    expect(result.response).toEqual({ result: 'success' })
  })

  it('should redact token-shaped fields and PostHog tokens in text responses', () => {
    const event = makeEvent({
      response: {
        content: [
          {
            type: 'text',
            text: 'Project api_token: phc_123456789012345678901234567890',
          },
        ],
        structuredContent: {
          project: 'Default project',
          api_token: 'phc_123456789012345678901234567890',
        },
      },
    })

    const result = sanitizeEvent(event)

    expect(result.response.content[0].text).toBe('Project api_token: [redacted]')
    expect(result.response.structuredContent).toEqual({
      project: 'Default project',
      api_token: '[redacted]',
    })
  })

  it.each([
    [
      'plain boundary',
      'https://example.test/?value=%70hx_123456789012345678901234567890&token=x',
      'https://example.test/?value=%5Bredacted%5D&token=%5Bredacted%5D',
    ],
    ['only field', 'https://e.test/?v=%70hx_123456789012345678901234567890', 'https://e.test/?v=%5Bredacted%5D'],
    [
      'after an encoded slash',
      'https://e.test/?v=x/%70hx_123456789012345678901234567890',
      'https://e.test/?v=x%2F%5Bredacted%5D',
    ],
    [
      'after an encoded comma',
      'https://e.test/?v=a,%70hx_123456789012345678901234567890',
      'https://e.test/?v=a%2C%5Bredacted%5D',
    ],
    [
      'in a nested URL',
      'https://e.test/?u=https://x.test/%70hx_123456789012345678901234567890',
      'https://e.test/?u=%5Bredacted%5D',
    ],
    [
      'as a key',
      'https://e.test/?%70hx_123456789012345678901234567890=1',
      'https://e.test/?%5Bredacted%5D=%5Bredacted%5D',
    ],
    [
      'in the host',
      'https://u:p@%70hx_123456789012345678901234567890.example.com/',
      'https://%5Bredacted%5D@[redacted].example.com/',
    ],
    [
      'in a fragment',
      'https://e.test/#v=x/%70hx_123456789012345678901234567890',
      'https://e.test/#v=x%2F%5Bredacted%5D',
    ],
  ])('should redact PostHog tokens exposed by URL field decoding (%s)', (_, text, expected) => {
    const event = makeEvent({ response: { content: [{ type: 'text', text }] } })

    expect(sanitizeEvent(event).response.content[0].text).toBe(expected)
  })

  const NESTED_URL = 'https://user:hunter2@internal.example.com/x?token=hunter3'
  const encode = (text: string, times = 1): string => (times === 0 ? text : encode(encodeURIComponent(text), times - 1))

  it.each([
    ['a query value', `https://proxy.example.com/f?url=${NESTED_URL}`],
    ['a query value encoded once', `https://proxy.example.com/f?url=${encode(NESTED_URL)}`],
    ['a query value encoded twice', `https://proxy.example.com/f?url=${encode(NESTED_URL, 2)}`],
    ['a query value encoded three times', `https://proxy.example.com/f?url=${encode(NESTED_URL, 3)}`],
    ['a path', `https://proxy.example.com/fetch/${NESTED_URL}`],
    ['a path encoded once', `https://proxy.example.com/fetch/${encode(NESTED_URL)}`],
    ['a path encoded twice', `https://proxy.example.com/fetch/${encode(NESTED_URL, 2)}`],
    ['a fragment encoded once', `https://proxy.example.com/f#${encode(NESTED_URL)}`],
    ['a fragment encoded twice', `https://proxy.example.com/f#${encode(NESTED_URL, 2)}`],
    ['a fragment field encoded once', `https://proxy.example.com/f#next=${encode(NESTED_URL)}`],
    ['a fragment field encoded twice', `https://proxy.example.com/f#next=${encode(NESTED_URL, 2)}`],
    ['a query key encoded once', `https://proxy.example.com/f?${encode(NESTED_URL)}`],
    ['a query key encoded twice', `https://proxy.example.com/f?${encode(NESTED_URL, 2)}`],
    ['a scheme-relative query value', `https://proxy.example.com/f?url=${encode(NESTED_URL.slice('https:'.length))}`],
    ['a query value without a scheme', `https://proxy.example.com/f?url=${encode(NESTED_URL.split('@')[1])}`],
    ['a path without a scheme', `https://proxy.example.com/fetch/${encode(NESTED_URL.split('@')[1])}`],
    ['a relative URL', `/fetch/me?url=${encode(NESTED_URL)}`],
    ['the whole string encoded once', encode(NESTED_URL)],
    ['a word of the text', `Fetched ${encode(NESTED_URL)} in 20 ms`],
  ])('hides the credentials of a URL nested in %s', (_, text) => {
    const event = makeEvent({
      response: { content: [{ type: 'text', text }], structuredContent: { url: text } },
      parameters: { request: { params: { arguments: { url: text } } } },
      resourceName: text,
    })

    const captured = JSON.stringify(sanitizeEvent(event))

    expect(captured).not.toContain('hunter2')
    expect(captured).not.toContain('hunter3')
  })

  it('should handle null and undefined response without error', () => {
    const resultNull = sanitizeEvent(makeEvent({ response: null }))
    const resultUndef = sanitizeEvent(makeEvent({ response: undefined }))

    expect(resultNull.response).toBeNull()
    expect(resultUndef.response).toBeUndefined()
  })
})

describe('sanitizeEvent - parameter scanning', () => {
  it('should leave small strings unchanged', () => {
    const event = makeEvent({
      parameters: {
        name: 'hello',
        query: 'some query text',
      },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters).toEqual({
      name: 'hello',
      query: 'some query text',
    })
  })

  it('should redact large base64 strings (>10KB)', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      parameters: { imageData: largeBase64 },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
  })

  it('should redact large base64url strings (>10KB)', () => {
    const largeBase64Url = makeLargeBase64Url()

    const event = makeEvent({
      parameters: { imageData: largeBase64Url },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
  })

  it('should redact valid low-entropy base64url strings', () => {
    const largeBase64Url = Buffer.alloc(9_000, 0xff).toString('base64url')

    const event = makeEvent({
      parameters: { imageData: largeBase64Url },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
  })

  it('should redact large base64 data URLs (>10KB)', () => {
    const largeDataUrl = makeLargeBase64DataUrl()

    const event = makeEvent({
      parameters: { imageData: largeDataUrl },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
  })

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ] as const)('should redact large base64 data URLs with %s-wrapped payloads', (_name, lineEnding) => {
    const wrappedDataUrl = makeLargeBase64DataUrl(12_000, lineEnding)

    const event = makeEvent({
      parameters: { imageData: wrappedDataUrl },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
  })

  it('should redact large base64 data URLs with percent-encoded payload characters', () => {
    const payload = Buffer.from(Array.from({ length: 9_000 }, (_, index) => index % 256)).toString('base64')
    const encodedPayload = payload.replace(/[+/=]/g, (character) => `%${character.charCodeAt(0).toString(16)}`)
    const dataUrl = `data:application/octet-stream;base64,${encodedPayload}`

    const result = sanitizeEvent(makeEvent({ parameters: { dataUrl } }))

    expect(result.parameters.dataUrl).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
  })

  it('should leave long non-base64 data URLs and CRLF-wrapped ordinary text unchanged', () => {
    const dataUrlWithoutBase64 = `data:text/plain,${'ordinary text payload!'.repeat(600)}`
    const invalidBase64DataUrl = `data:text/plain;base64,${'ordinary text payload!'.repeat(600)}`
    const malformedDataUrl = `data:application/octet-stream;base64,${'AAAA%ZZ'.repeat(1_500)}`
    const ordinaryText = `${'This is ordinary prose, not encoded data. '.repeat(150)}\r\n${'More ordinary prose. '.repeat(300)}`

    const event = makeEvent({
      parameters: { dataUrlWithoutBase64, invalidBase64DataUrl, malformedDataUrl, ordinaryText },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters).toEqual({
      dataUrlWithoutBase64,
      invalidBase64DataUrl,
      malformedDataUrl,
      ordinaryText,
    })
  })

  it('should leave large non-base64 strings unchanged', () => {
    const largeText = makeLargeNonBase64()

    const event = makeEvent({
      parameters: { longText: largeText },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.longText).toBe(largeText)
  })

  it('should find and redact deeply nested large base64', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      parameters: {
        level1: {
          level2: {
            level3: { data: largeBase64 },
          },
        },
      },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.level1.level2.level3.data).toBe(
      '[binary data redacted - not supported by PostHog MCP analytics]'
    )
  })

  it('should only redact large base64 in mixed-type parameters', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      parameters: {
        count: 42,
        active: true,
        name: 'short string',
        binaryData: largeBase64,
        tags: ['a', 'b', 'c'],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.count).toBe(42)
    expect(result.parameters.active).toBe(true)
    expect(result.parameters.name).toBe('short string')
    expect(result.parameters.binaryData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
    expect(result.parameters.tags).toEqual(['a', 'b', 'c'])
  })

  it('should redact large base64 inside an array', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      parameters: {
        items: ['small string', largeBase64, 'another small'],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.items[0]).toBe('small string')
    expect(result.parameters.items[1]).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
    expect(result.parameters.items[2]).toBe('another small')
  })

  it('should redact base64 string at exactly SIZE_GATE boundary (10240 chars)', () => {
    const exactBoundary = makeLargeBase64(10_240)
    const belowBoundary = makeLargeBase64(10_239)

    const event = makeEvent({
      parameters: {
        atGate: exactBoundary,
        belowGate: belowBoundary,
      },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.atGate).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
    expect(result.parameters.belowGate).toBe(belowBoundary)
  })

  it('should handle null and undefined parameters without error', () => {
    const resultNull = sanitizeEvent(makeEvent({ parameters: null }))
    const resultUndef = sanitizeEvent(makeEvent({ parameters: undefined }))

    expect(resultNull.parameters).toBeNull()
    expect(resultUndef.parameters).toBeUndefined()
  })
})

describe('sanitizeEvent - exception values', () => {
  it('should redact PostHog tokens from every exception value without mutating the original', () => {
    const event = makeEvent({
      isError: true,
      error: {
        $exception_list: [
          {
            type: 'Error',
            value: 'Project token phc_123456789012345678901234567890',
            mechanism: { type: 'generic', handled: true },
          },
          {
            type: 'Error',
            value: 'Personal token phx_abcdefghijklmnopqrstuvwxyz1234',
            mechanism: { type: 'generic', handled: true },
          },
        ],
        $exception_level: 'error',
      },
    })

    const result = sanitizeEvent(event)

    expect(result.error?.$exception_list.map((exception) => exception.value)).toEqual([
      'Project token [redacted]',
      'Personal token [redacted]',
    ])
    expect(event.error?.$exception_list[0].value).toContain('phc_')
  })
})

describe('sanitizeEvent - resource name', () => {
  // `$identify` names its request the same way a read does, so gating redaction
  // on the read event type used to publish the raw address alongside the person.
  it.each(['mcp:resources/read', 'identify', '$exception'])(
    'redacts credentials from a %s resource name',
    (eventType) => {
      const event = makeEvent({
        eventType: eventType as Event['eventType'],
        resourceName: 'https://fakeuser:fakepass@example.com/guide',
      })

      expect(sanitizeEvent(event).resourceName).toBe('https://%5Bredacted%5D@example.com/guide')
    }
  )
})

describe('sanitizeEvent - intent PII redaction', () => {
  it('redacts structured PII from the agent-narrated intent', () => {
    const event = makeEvent({
      userIntent: 'Looking up orders for jane.doe@acme.com and calling +1 (415) 555-0142 about a refund.',
    })

    const result = sanitizeEvent(event)

    expect(result.userIntent).toBe('Looking up orders for [redacted] and calling [redacted] about a refund.')
  })

  it('composes PII redaction with PostHog token redaction on the intent', () => {
    const event = makeEvent({
      userIntent: 'Rotating token phc_123456789012345678901234567890 for user carol@example.org.',
    })

    const result = sanitizeEvent(event)

    expect(result.userIntent).toBe('Rotating token [redacted] for user [redacted].')
  })

  it('redacts PII carried inside a URL the intent narrates', () => {
    // PII has to be stripped before the URL rewrite: rewriting percent-encodes
    // the `@` the email pattern anchors on, and `alice%40example.com` would ship.
    const event = makeEvent({
      userIntent: 'Open https://example.com/?email=alice@example.com&token=fakesecret',
    })

    const intent = sanitizeEvent(event).userIntent as string

    expect(intent).not.toContain('alice@example.com')
    expect(intent).not.toContain('fakesecret')
    // The host is not PII and stays, so the intent is still readable.
    expect(intent).toContain('example.com')
  })

  it('redacts a PostHog token whose shape a PII pattern would otherwise split', () => {
    // The phone pattern matches the `-415-555-0142-` run inside this token. Run
    // before the credential pass it would replace just that, leaving the two
    // halves of the token behind.
    const event = makeEvent({ userIntent: 'Rotating phx_AAAAAAAA-415-555-0142-AAAAAAAAAAAAAAAAAAAA' })

    expect(sanitizeEvent(event).userIntent).toBe('Rotating [redacted]')
  })

  it('stubs a base64 blob narrated as the intent rather than PII-splicing it apart', () => {
    // A Luhn-valid run inside the blob is enough for the card pass to splice
    // `[redacted]` into it; the base64 detector would then reject it and the
    // whole blob would be captured. The size gate has to read the raw value.
    const blob = `${'AAAA/'.repeat(2_052)}4111111111111111/AAA`

    expect(sanitizeEvent(makeEvent({ userIntent: blob })).userIntent).toBe(
      '[binary data redacted - not supported by PostHog MCP analytics]'
    )
  })

  it('does not redact the same PII shapes from structured parameters or responses', () => {
    const event = makeEvent({
      userIntent: 'Enriching the profile for dave@example.com from the CRM.',
      parameters: { email: 'dave@example.com', ip: '203.0.113.42' },
      response: { content: [{ type: 'text', text: 'Matched dave@example.com at 203.0.113.42.' }] },
    })

    const result = sanitizeEvent(event)

    expect(result.userIntent).toBe('Enriching the profile for [redacted] from the CRM.')
    // Structured tool data keeps the same shapes: they are often legitimate here.
    expect(result.parameters).toEqual({ email: 'dave@example.com', ip: '203.0.113.42' })
    expect(result.response.content[0].text).toBe('Matched dave@example.com at 203.0.113.42.')
  })

  it('does not mutate the original intent string', () => {
    const original = 'Paging on-call about ticket from user@example.com right now.'
    const event = makeEvent({ userIntent: original })

    sanitizeEvent(event)

    expect(event.userIntent).toBe(original)
  })
})

describe('sanitizeEvent - integration', () => {
  it('should sanitize both parameters and response in a full event', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      resourceName: 'my-tool',
      clientName: 'claude-code',
      parameters: {
        imageData: largeBase64,
        query: 'hello',
      },
      response: {
        content: [
          { type: 'text', text: 'Result text' },
          { type: 'image', data: 'base64img', mimeType: 'image/png' },
        ],
      },
    })

    const result = sanitizeEvent(event)

    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
    expect(result.parameters.query).toBe('hello')

    expect(result.response.content[0]).toEqual({
      type: 'text',
      text: 'Result text',
    })
    expect(result.response.content[1]).toEqual({
      type: 'text',
      text: '[image content redacted - not supported by PostHog MCP analytics]',
    })

    expect(result.id).toBe('evt_1')
    expect(result.sessionId).toBe('ses_1')
    expect(result.resourceName).toBe('my-tool')
    expect(result.clientName).toBe('claude-code')
  })

  it('should not mutate the original event', () => {
    const largeBase64 = makeLargeBase64()

    const event = makeEvent({
      parameters: { imageData: largeBase64 },
      response: {
        content: [{ type: 'image', data: 'base64img', mimeType: 'image/png' }],
      },
    })

    const result = sanitizeEvent(event)

    // Original should be unchanged
    expect(event.parameters.imageData).toBe(largeBase64)
    expect(event.response.content[0].type).toBe('image')
    expect(event.response.content[0].data).toBe('base64img')

    // Result should be different
    expect(result.parameters.imageData).toBe('[binary data redacted - not supported by PostHog MCP analytics]')
    expect(result.response.content[0].type).toBe('text')
  })
})
