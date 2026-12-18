import type { PostHogEventProperties } from '../types'
import { safeJsonStringify } from '../utils'

import { buildV1Body, serializeBuiltV1Event, serializeV1Event, wireProblem } from './serialize'
import { buildV1Event } from './transform'

const utf8Bytes = (value: string): number => Buffer.byteLength(value, 'utf8')

function message(overrides: PostHogEventProperties = {}): PostHogEventProperties {
  return {
    event: 'test-event',
    distinct_id: 'user-123',
    uuid: '0189dcd5-5311-7d40-8db0-9496a2eef37b',
    timestamp: '2024-01-15T10:30:00.000Z',
    properties: {},
    ...overrides,
  }
}

const MESSAGES: [string, PostHogEventProperties][] = [
  ['empty properties', message()],
  [
    'promoted fields and options',
    message({
      $set: { plan: 'pro' },
      properties: { $session_id: 's1', $window_id: 'w1', $cookieless_mode: true, nested: { a: [1, 2] } },
    }),
  ],
  ['multibyte characters', message({ event: 'café ☕', properties: { emoji: '🦔🦔', euro: '€' } })],
]

describe('serializeV1Event', () => {
  it.each(MESSAGES)('produces the JSON of the whole wire event (%s)', (_name, input) => {
    expect(serializeV1Event(input).json).toBe(safeJsonStringify(buildV1Event(input)))
  })

  it.each(MESSAGES)('measures UTF-8 bytes of the event and of its properties (%s)', (_name, input) => {
    const serialized = serializeV1Event(input)

    expect(serialized.uuid).toBe(input.uuid)
    expect(serialized.bytes).toBe(utf8Bytes(serialized.json))
    expect(serialized.propertiesBytes).toBe(utf8Bytes(safeJsonStringify(buildV1Event(input).properties)))
  })

  it('repairs lone surrogates in property strings to U+FFFD and leaves pairs and escaped backslashes alone', () => {
    const serialized = serializeV1Event(
      message({
        properties: { lone: 'a\ud800b', low: '\udc00', pair: '🦔', text: '\\ud800', nested: { x: ['\udbff'] } },
      })
    )

    expect(JSON.parse(serialized.json).properties).toEqual({
      lone: 'a\ufffdb',
      low: '\ufffd',
      pair: '🦔',
      text: '\\ud800',
      nested: { x: ['\ufffd'] },
    })
    expect(serialized.bytes).toBe(utf8Bytes(serialized.json))
  })

  it('repairs lone surrogates in option keys and values to U+FFFD', () => {
    const serialized = serializeV1Event(message({ options: { custom: 'a\ud800', ['k\udc00']: true } }))

    expect(JSON.parse(serialized.json).options).toEqual({ custom: 'a\ufffd', ['k\ufffd']: true })
    expect(serialized.bytes).toBe(utf8Bytes(serialized.json))
  })

  it('counts bytes, not UTF-16 code units', () => {
    const serialized = serializeV1Event(message({ properties: { emoji: '🦔'.repeat(10) } }))

    expect(serialized.bytes).toBeGreaterThan(serialized.json.length)
  })
})

describe('serializeBuiltV1Event', () => {
  it.each(MESSAGES)('serializes an event parsed back from its JSON to the same result (%s)', (_name, input) => {
    const serialized = serializeV1Event(input)

    expect(serializeBuiltV1Event(JSON.parse(serialized.json))).toEqual(serialized)
  })
})

describe('buildV1Body', () => {
  const events = MESSAGES.map(([, input]) => serializeV1Event(input))
  const wireEvents = MESSAGES.map(([, input]) => buildV1Event(input))

  it('matches the serialized envelope byte for byte and omits historical_migration by default', () => {
    const body = buildV1Body(events, { createdAt: '2024-01-15T10:30:01.000Z', historicalMigration: false })

    expect(body).toBe(safeJsonStringify({ created_at: '2024-01-15T10:30:01.000Z', batch: wireEvents }))
    expect(JSON.parse(body)).not.toHaveProperty('historical_migration')
  })

  it('includes historical_migration only when true', () => {
    const body = buildV1Body(events, { createdAt: 'now', historicalMigration: true })

    expect(body).toBe(safeJsonStringify({ created_at: 'now', historical_migration: true, batch: wireEvents }))
  })

  it('produces an empty batch array for no events', () => {
    expect(JSON.parse(buildV1Body([], { createdAt: 'now', historicalMigration: false }))).toEqual({
      created_at: 'now',
      batch: [],
    })
  })
})

describe('wireProblem', () => {
  it.each<[string, PostHogEventProperties, boolean]>([
    ['a valid event', message(), false],
    ['an empty name', message({ event: '' }), true],
    ['a missing name', message({ event: undefined }), true],
    ['a non-string name', message({ event: { name: 'x' } as unknown as string }), true],
    ['a missing distinct id', message({ distinct_id: undefined }), true],
    ['a null distinct id', message({ distinct_id: null }), true],
    ['a number distinct id', message({ distinct_id: 42 }), true],
    ['an empty distinct id', message({ distinct_id: '' }), false],
    ['a lone surrogate in the name', message({ event: 'e\ud800' }), true],
    ['a lone surrogate in the distinct id', message({ distinct_id: '\udc00user' }), true],
    ['a lone surrogate in the session id', message({ properties: { $session_id: 's\ud800' } }), true],
    ['a lone surrogate in the window id', message({ properties: { $window_id: 'w\ud800' } }), true],
    ['a lone surrogate in another property', message({ properties: { other: '\ud800' } }), false],
    ['a valid surrogate pair in the name', message({ event: 'hog 🦔' }), false],
  ])('%s', (_name, input, invalid) => {
    expect(wireProblem(input) !== undefined).toBe(invalid)
  })
})
