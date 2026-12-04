/// <reference types="vite/client" />
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import schema from './schema.js'
import { api } from './_generated/api.js'
import { version } from './version.js'

const modules = import.meta.glob('./**/*.ts')

type SentEvent = { event: string; properties: Record<string, unknown> }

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
  test.each([true, false])(
    'the disableGeoip argument (%s) wins over a $geoip_disable property',
    async (disableGeoip) => {
      const events = stubCapture()
      const t = convexTest(schema, modules)
      await t.action(api.lib.capture, {
        distinctId: 'user-1',
        event: 'signed_up',
        properties: JSON.stringify({ $geoip_disable: !disableGeoip }),
        disableGeoip,
      })
      expect(events).toHaveLength(1)
      expect(events[0].properties.$geoip_disable).toBe(disableGeoip)
    }
  )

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
})
