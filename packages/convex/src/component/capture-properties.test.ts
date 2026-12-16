/// <reference types="vite/client" />
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import schema from './schema.js'
import { api } from './_generated/api.js'
import { version } from './version.js'

const modules = import.meta.glob('./**/*.ts')

type SentEvent = { event: string; distinct_id: string; properties: Record<string, unknown> }

const originalFetch = global.fetch

async function readBody(body: unknown): Promise<string> {
  if (typeof body === 'string') return body
  const bytes = Buffer.from(await new Response(body as BodyInit).arrayBuffer())
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes).toString() : bytes.toString()
}

function stubCapture(): SentEvent[] {
  const events: SentEvent[] = []
  global.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    if (url.toString().includes('/i/v1/analytics/events')) {
      events.push(...(JSON.parse(await readBody(init?.body)).batch as SentEvent[]))
    }
    return new Response('{"results":{}}', { status: 200 })
  }) as unknown as typeof fetch
  return events
}

beforeEach(() => {
  // A host no other test uses gives this file its own cached client.
  process.env.POSTHOG_PROJECT_TOKEN = 'phc_capture_properties'
  process.env.POSTHOG_HOST = 'https://capture-properties.example.com'
})
afterEach(() => {
  global.fetch = originalFetch
  delete process.env.POSTHOG_PROJECT_TOKEN
  delete process.env.POSTHOG_HOST
})

describe('component capture properties', () => {
  test('disableGeoip: true wins over a $geoip_disable: false property', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, {
      distinctId: 'user-1',
      event: 'signed_up',
      properties: JSON.stringify({ $geoip_disable: false }),
      disableGeoip: true,
    })
    expect(events).toHaveLength(1)
    expect(events[0].properties.$geoip_disable).toBe(true)
  })

  test('a $geoip_disable: true property keeps GeoIP off when disableGeoip is false', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, {
      distinctId: 'user-1',
      event: 'signed_up',
      properties: JSON.stringify({ $geoip_disable: true }),
      disableGeoip: false,
    })
    expect(events[0].properties.$geoip_disable).toBe(true)
  })

  test('disableGeoip: false sends GeoIP on when no property sets it', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, { distinctId: 'user-1', event: 'signed_up', disableGeoip: false })
    expect(events[0].properties.$geoip_disable).not.toBe(true)
  })

  test('explicit groups replace a $groups property', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, {
      distinctId: 'user-1',
      event: 'signed_up',
      properties: JSON.stringify({ $groups: { team: 'injected' } }),
      groups: JSON.stringify({ company: 'acme' }),
    })
    expect(events[0].properties.$groups).toEqual({ company: 'acme' })
  })

  test('a $groups property is kept when no groups are passed', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, {
      distinctId: 'user-1',
      event: 'signed_up',
      properties: JSON.stringify({ $groups: { team: 'own' } }),
    })
    expect(events[0].properties.$groups).toEqual({ team: 'own' })
  })

  test('capture disables GeoIP by default even when a property enables it', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, {
      distinctId: 'user-1',
      event: 'signed_up',
      properties: JSON.stringify({ $geoip_disable: false }),
    })
    expect(events[0].properties.$geoip_disable).toBe(true)
  })

  test('captureException disables GeoIP even when a property enables it', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.captureException, {
      distinctId: 'user-1',
      errorMessage: 'boom',
      additionalProperties: JSON.stringify({ $geoip_disable: false }),
    })
    expect(events.find((event) => event.event === '$exception')?.properties.$geoip_disable).toBe(true)
  })

  test('capture keeps the posthog-convex library label', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.capture, {
      distinctId: 'user-1',
      event: 'signed_up',
      properties: JSON.stringify({ $lib: 'web', $lib_version: '0.0.1' }),
    })
    expect(events[0].properties).toMatchObject({ $lib: 'posthog-convex', $lib_version: version })
  })

  test('captureException keeps the posthog-convex library label', async () => {
    const events = stubCapture()
    const t = convexTest(schema, modules)
    await t.action(api.lib.captureException, {
      distinctId: 'user-1',
      errorMessage: 'boom',
      additionalProperties: JSON.stringify({ $lib: 'web', $lib_version: '0.0.1' }),
    })
    expect(events.find((event) => event.event === '$exception')?.properties).toMatchObject({
      $lib: 'posthog-convex',
      $lib_version: version,
    })
  })

  test.each([
    [
      'plain properties become $set',
      { plan: 'pro', $anon_distinct_id: 'anon-1' },
      { $set: { plan: 'pro' }, $anon_distinct_id: 'anon-1' },
    ],
    [
      '$set and $set_once pass through',
      { $set: { plan: 'pro' }, $set_once: { first_seen: '2026-01-01' } },
      { $set: { plan: 'pro' }, $set_once: { first_seen: '2026-01-01' } },
    ],
  ])('identify waits for the $identify request to finish (%s)', async (_label, properties, expected) => {
    const events: SentEvent[] = []
    let requestReceived!: () => void
    const received = new Promise<void>((resolve) => (requestReceived = resolve))
    let releaseResponse!: () => void
    const released = new Promise<void>((resolve) => (releaseResponse = resolve))
    global.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (url.toString().includes('/i/v1/analytics/events')) {
        events.push(...(JSON.parse(await readBody(init?.body)).batch as SentEvent[]))
        requestReceived()
        await released
      }
      return new Response('{"results":{}}', { status: 200 })
    }) as unknown as typeof fetch

    const t = convexTest(schema, modules)
    let settled = false
    const action = t
      .action(api.lib.identify, { distinctId: 'user-1', properties: JSON.stringify(properties) })
      .finally(() => (settled = true))
    await received
    // Let any continuation of a fire-and-forget send settle the action before checking it.
    for (let turn = 0; turn < 20; turn++) await Promise.resolve()
    expect(settled).toBe(false)

    releaseResponse()
    await action
    const identify = events.find((event) => event.event === '$identify')
    expect(identify?.distinct_id).toBe('user-1')
    expect(identify?.properties).toMatchObject(expected)
  })
})
