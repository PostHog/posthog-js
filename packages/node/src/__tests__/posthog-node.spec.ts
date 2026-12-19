import { CaptureError, PostHog, PostHogOptions, RemoteConfigPayloadError } from '@/entrypoints/index.node'
import { _resetDeprecationWarningsForTests } from '@/client'
import ErrorTracking from '@/extensions/error-tracking'
import type { IPostHog } from '@/types'
import {
  anyCaptureUrl,
  anyFlagsCall,
  anyLocalEvalCall,
  apiImplementation,
  lastCaptureBatch,
  lastSentBatch,
  sentEvents,
  v1Response,
  wait,
  waitForPromises,
} from './utils'
import { randomUUID } from 'crypto'
import { setTimeout as waitWithRealTimers } from 'node:timers/promises'
import { UUID_REGEX } from '@posthog/core'

vi.mock('../version', () => ({ version: '1.2.3' }))

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

const invalidUuidCases = [
  ['arbitrary string', 'not-a-uuid'],
  ['empty string', ''],
  ['32-character hex string', '0189dcd553117d408db09496a2eef37b'],
  ['braced UUID', '{0189dcd5-5311-7d40-8db0-9496a2eef37b}'],
  ['URN UUID', 'urn:uuid:0189dcd5-5311-7d40-8db0-9496a2eef37b'],
] as const

const posthogImmediateResolveOptions: PostHogOptions = {
  fetchRetryCount: 0,
}

const waitForFlushTimer = async (): Promise<void> => {
  await waitForPromises()
  // To trigger the flush via the timer
  vi.runOnlyPendingTimers()
  // Then wait for the flush promise
  await waitForPromises()
}

const getLastBatchEvents = (): any[] | undefined => {
  expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.objectContaining({ method: 'POST' }))
  return lastSentBatch(mockedFetch)
}

describe('PostHog Node.js', () => {
  let posthog: PostHog

  let warnSpy: vi.SpyInstance
  let logSpy: vi.SpyInstance
  let infoSpy: vi.SpyInstance
  let errorSpy: vi.SpyInstance

  vi.useFakeTimers()

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      fetchRetryCount: 0,
      disableCompression: true,
    })

    mockedFetch.mockResolvedValue(v1Response())
  })

  afterEach(async () => {
    mockedFetch.mockResolvedValue(v1Response())

    // ensure clean shutdown & no test interdependencies
    await posthog.shutdown()
    warnSpy.mockRestore()
    logSpy.mockRestore()
    errorSpy.mockRestore()
  })

  describe('core methods', () => {
    it('exposes exception capture methods at runtime', () => {
      const client: IPostHog = posthog

      expect(typeof client.captureException).toBe('function')
      expect(typeof client.captureExceptionImmediate).toBe('function')
    })

    it('should capture an event to shared queue', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' }, groups: { org: 123 } })

      await waitForFlushTimer()

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toEqual([
        {
          distinct_id: '123',
          event: 'test-event',
          properties: {
            $groups: { org: 123 },
            foo: 'bar',
            $geoip_disable: true,
            $lib: 'posthog-node',
            $lib_version: '1.2.3',
            $is_server: true,
          },
          uuid: expect.any(String),
          timestamp: expect.any(String),
        },
      ])
      expect(lastCaptureBatch(mockedFetch)?.[0].properties).toMatchObject({
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
      })
      const [, options] = mockedFetch.mock.calls.at(-1)!
      expect((options as any).headers['PostHog-Sdk-Info']).toBe('posthog-node/1.2.3')
    })

    it('flush waits for pending captureException async work before flushing', async () => {
      mockedFetch.mockClear()
      const originalBuildEventMessage = ErrorTracking.buildEventMessage
      const buildEventMessageSpy = vi.spyOn(ErrorTracking, 'buildEventMessage').mockImplementation(async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return originalBuildEventMessage(...args)
      })

      try {
        posthog.captureException(new Error('boom'), { distinctId: 'user-1' })
        const flushPromise = posthog.flush()
        expect(mockedFetch).not.toHaveBeenCalled()

        vi.advanceTimersByTime(10)
        await flushPromise

        const batchEvents = getLastBatchEvents()
        expect(batchEvents).toHaveLength(1)
        expect(batchEvents?.[0]).toMatchObject({
          distinct_id: 'user-1',
          event: '$exception',
        })
      } finally {
        buildEventMessageSpy.mockRestore()
      }
    })

    it('safely flushes circular event properties', async () => {
      const circularProperties: Record<string, any> = { foo: 'bar' }
      circularProperties.message = circularProperties

      posthog.capture({ distinctId: '123', event: 'test-event', properties: circularProperties })
      await (posthog as any).promiseQueue.join()

      await expect(posthog.flush()).resolves.toBeUndefined()

      const batchEvents = getLastBatchEvents()
      expect(batchEvents?.[0].properties).toMatchObject({
        foo: 'bar',
        message: {
          foo: 'bar',
          message: '[Circular]',
        },
      })
    })

    it('should not include $is_server when isServer is false (client/CLI usage)', async () => {
      const cliClient = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        isServer: false,
      })

      try {
        cliClient.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })

        await waitForFlushTimer()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            event: 'test-event',
            properties: expect.objectContaining({
              $lib: 'posthog-node',
            }),
          })
        )
        expect(batchEvents?.[0]?.properties).not.toHaveProperty('$is_server')
      } finally {
        await cliClient.shutdown()
      }
    })

    it('shouldnt muddy subsequent capture calls', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' }, groups: { org: 123 } })

      await waitForFlushTimer()
      expect(getLastBatchEvents()?.[0]).toEqual(
        expect.objectContaining({
          distinct_id: '123',
          event: 'test-event',
          properties: expect.objectContaining({
            $groups: { org: 123 },
            foo: 'bar',
          }),
        })
      )
      mockedFetch.mockClear()

      posthog.capture({
        distinctId: '123',
        event: 'test-event',
        properties: { foo: 'bar' },
        groups: { other_group: 'x' },
      })

      await waitForFlushTimer()
      expect(getLastBatchEvents()?.[0]).toEqual(
        expect.objectContaining({
          distinct_id: '123',
          event: 'test-event',
          properties: expect.objectContaining({
            $groups: { other_group: 'x' },
            foo: 'bar',
            $geoip_disable: true,
          }),
        })
      )
    })

    it('should capture identify events on shared queue', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.identify({ distinctId: '123', properties: { foo: 'bar' } })
      await waitForFlushTimer()

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          event: '$identify',
          properties: {
            $set: {
              foo: 'bar',
            },
            $geoip_disable: true,
          },
        },
      ])
    })

    it('should handle identify using $set and $set_once', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.identify({ distinctId: '123', properties: { $set: { foo: 'bar' }, $set_once: { vip: true } } })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          event: '$identify',
          properties: {
            $set: {
              foo: 'bar',
            },
            $set_once: {
              vip: true,
            },
            $geoip_disable: true,
          },
        },
      ])
    })

    it('should handle identify using $set_once', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.identify({ distinctId: '123', properties: { foo: 'bar', $set_once: { vip: true } } })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          event: '$identify',
          properties: {
            $set: {
              foo: 'bar',
            },
            $set_once: {
              vip: true,
            },
            $geoip_disable: true,
          },
        },
      ])
    })

    it('should capture alias events on shared queue', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.alias({ distinctId: '123', alias: '1234' })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          event: '$create_alias',
          properties: {
            distinct_id: '123',
            alias: '1234',
            $geoip_disable: true,
          },
        },
      ])
    })

    it('should await the network request when identifyImmediate is awaited', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)

      let finishRequest!: (response: Response) => void
      mockedFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (finishRequest = resolve)))
      let settled = false
      const identify = posthog.identifyImmediate({ distinctId: '123', properties: { foo: 'bar' } }).then(() => {
        settled = true
      })

      try {
        await vi.advanceTimersByTimeAsync(0)
        expect(mockedFetch).toHaveBeenCalledTimes(1)
        expect(settled).toBe(false)
      } finally {
        finishRequest(new Response('{}', { status: 200 }))
      }
      await identify
      expect(settled).toBe(true)
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          event: '$identify',
          properties: {
            $set: {
              foo: 'bar',
            },
            $geoip_disable: true,
          },
        },
      ])
    })

    it.each([
      ['set properties', { properties: { foo: 'bar' } }, { $set: { foo: 'bar' } }, '$set_once'],
      [
        'set once properties',
        { propertiesOnce: { first_seen: '2026-06-15' } },
        { $set_once: { first_seen: '2026-06-15' } },
        '$set',
      ],
      [
        'set and set once properties',
        { properties: { foo: 'bar' }, propertiesOnce: { first_seen: '2026-06-15' } },
        { $set: { foo: 'bar' }, $set_once: { first_seen: '2026-06-15' } },
        undefined,
      ],
    ] as Array<
      [
        string,
        { properties?: Record<string, any>; propertiesOnce?: Record<string, any> },
        Record<string, any>,
        string | undefined,
      ]
    >)(
      'should capture a $set event from setPersonProperties with %s',
      async (_, input, expectedProperties, absentKey) => {
        expect(mockedFetch).toHaveBeenCalledTimes(0)

        posthog.setPersonProperties({
          distinctId: '123',
          ...input,
        })
        await waitForFlushTimer()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents).toMatchObject([
          {
            distinct_id: '123',
            event: '$set',
            properties: {
              ...expectedProperties,
              $geoip_disable: true,
            },
          },
        ])
        if (absentKey) {
          expect(batchEvents?.[0]?.properties).not.toHaveProperty(absentKey)
        }
      }
    )

    it.each([
      ['single property', 'plan', ['plan']],
      ['multiple properties', ['plan', 'email'], ['plan', 'email']],
    ] as Array<[string, string | string[], string[]]>)(
      'should capture a $set event with a $unset array for %s',
      async (_, properties, expectedUnset) => {
        expect(mockedFetch).toHaveBeenCalledTimes(0)

        posthog.unsetPersonProperties({ distinctId: '123', properties })
        await waitForFlushTimer()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents).toMatchObject([
          {
            distinct_id: '123',
            event: '$set',
            properties: {
              $unset: expectedUnset,
              $geoip_disable: true,
            },
          },
        ])
      }
    )

    it.each([
      ['empty array', []],
      ['empty string', ''],
      ['whitespace string', ' '],
    ] as Array<[string, string | string[]]>)(
      'should not capture an event when unsetPersonProperties is given %s',
      async (_, properties) => {
        posthog.unsetPersonProperties({ distinctId: '123', properties })
        await waitForFlushTimer()

        expect(mockedFetch).not.toHaveBeenCalled()
      }
    )

    it('should serialize timestamp overrides as the equivalent UTC instant', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.capture({
        event: 'custom-time',
        distinctId: '123',
        properties: { callerTimestamp: '2021-02-03T04:05:06.000-04:00' },
        timestamp: new Date('2021-02-03T04:05:06.000-04:00'),
      })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          properties: { callerTimestamp: '2021-02-03T04:05:06.000-04:00' },
          timestamp: '2021-02-03T08:05:06.000Z',
          event: 'custom-time',
          uuid: expect.any(String),
        },
      ])
    })

    it('should allow overriding uuid', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      const uuid = randomUUID()
      posthog.capture({ event: 'custom-time', distinctId: '123', uuid })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          timestamp: expect.any(String),
          event: 'custom-time',
          uuid: uuid,
        },
      ])
    })

    it.each(invalidUuidCases)(
      'should generate a new uuid when provided uuid is an invalid %s',
      async (_, invalidUuid) => {
        expect(mockedFetch).toHaveBeenCalledTimes(0)
        posthog.capture({ event: 'custom-time', distinctId: '123', uuid: invalidUuid })
        await waitForFlushTimer()
        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0].uuid).toMatch(UUID_REGEX)
        expect(batchEvents?.[0].uuid).not.toBe(invalidUuid)
      }
    )

    it('should respect disableGeoip setting if passed in', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      posthog.capture({
        distinctId: '123',
        event: 'test-event',
        properties: { foo: 'bar' },
        groups: { org: 123 },
        disableGeoip: false,
      })

      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents?.[0].properties).toEqual({
        $groups: { org: 123 },
        foo: 'bar',
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
        $geoip_disable: false,
        $is_server: true,
      })
    })

    it('should use default is set, and override on specific disableGeoip calls', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      const client = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        disableGeoip: false,
        disableCompression: true,
      })
      client.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' }, groups: { org: 123 } })

      await waitForFlushTimer()

      let batchEvents = getLastBatchEvents()
      expect(batchEvents?.[0].properties).toEqual({
        $groups: { org: 123 },
        foo: 'bar',
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
        $is_server: true,
      })

      client.capture({
        distinctId: '123',
        event: 'test-event',
        properties: { foo: 'bar' },
        groups: { org: 123 },
        disableGeoip: true,
      })

      await waitForFlushTimer()

      batchEvents = getLastBatchEvents()
      expect(batchEvents?.[0].properties).toEqual({
        $groups: { org: 123 },
        foo: 'bar',
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
        $geoip_disable: true,
        $is_server: true,
      })

      client.capture({
        distinctId: '123',
        event: 'test-event',
        properties: { foo: 'bar' },
        groups: { org: 123 },
        disableGeoip: false,
      })

      await waitForFlushTimer()
      await waitForPromises()

      batchEvents = getLastBatchEvents()
      expect(batchEvents?.[0].properties).toEqual({
        $groups: { org: 123 },
        foo: 'bar',
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
        $geoip_disable: false,
        $is_server: true,
      })

      await client.shutdown()
    })

    it('should include registered properties in captured events', async () => {
      posthog.register({ registered_prop: 'registered_value', another: 123 })

      posthog.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })

      await waitForFlushTimer()

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toEqual([
        expect.objectContaining({
          distinct_id: '123',
          event: 'test-event',
          properties: expect.objectContaining({
            registered_prop: 'registered_value',
            another: 123,
            foo: 'bar',
          }),
        }),
      ])
    })

    it('should allow capture properties to override registered properties', async () => {
      posthog.register({ foo: 'registered_value', only_registered: 'yes' })

      posthog.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'override_value' } })

      await waitForFlushTimer()

      const batchEvents = getLastBatchEvents()
      // The registered-only property should still be present
      expect(batchEvents?.[0].properties).toEqual(
        expect.objectContaining({
          only_registered: 'yes',
          foo: 'override_value',
        })
      )
    })

    it('should stop including unregistered properties', async () => {
      posthog.register({ foo: 'bar', remove_me: 'value' })
      posthog.unregister('remove_me')

      posthog.capture({ distinctId: '123', event: 'test-event' })

      await waitForFlushTimer()

      const batchEvents = getLastBatchEvents()
      expect(batchEvents?.[0].properties).toEqual(
        expect.objectContaining({
          foo: 'bar',
        })
      )
      expect(batchEvents?.[0].properties).not.toHaveProperty('remove_me')
    })

    it('logs event names, never event content, in debug mode', async () => {
      const infoSpy = vi.spyOn((posthog as any)._logger, 'info').mockImplementation(() => {})
      posthog.debug(true)
      posthog.capture({ distinctId: 'user', event: 'debug-event', properties: { secret: 'SECRET-VALUE' } })
      await waitForFlushTimer()

      const logged = JSON.stringify(infoSpy.mock.calls)
      expect(logged).toContain('flush')
      expect(logged).not.toContain('SECRET-VALUE')
      infoSpy.mockRestore()
    })

    it('should warn if capture is called with a string', () => {
      posthog.debug(true)
      // @ts-expect-error - Testing the warning when passing a string instead of an object
      posthog.capture('test-event')
      expect(warnSpy).toHaveBeenCalledWith(
        '[PostHog]',
        'Called capture() with a string as the first argument when an object was expected.'
      )
      warnSpy.mockRestore()
    })
  })

  describe('flushInterval', () => {
    it('defaults to 5000 for Node', () => {
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
      })

      expect((ph as any).flushInterval).toBe(5000)
    })
  })

  describe('maxQueueSize', () => {
    const queueCaps = (options: PostHogOptions): { analytics: number; ai: number } => {
      const ph = new PostHog('TEST_API_KEY', { host: 'http://example.com', ...options }) as any
      return {
        analytics: ph._captureLaneConfig('/i/v1/analytics/events').maxQueueSize,
        ai: ph._captureLaneConfig('/i/v1/ai/events').maxQueueSize,
      }
    }

    it('defaults to 10000, higher than the shared core default of 1000', () => {
      expect(queueCaps({})).toEqual({ analytics: 10000, ai: 1000 })
    })

    it('still honors an explicit override, for analytics events only', () => {
      expect(queueCaps({ maxQueueSize: 42, flushAt: 1 })).toEqual({ analytics: 42, ai: 1000 })
    })

    it('keeps the Node default when a wrapper forwards maxQueueSize: undefined', () => {
      expect(queueCaps({ maxQueueSize: undefined })).toEqual({ analytics: 10000, ai: 1000 })
    })

    it('drops the oldest analytics events beyond the cap and reports them once', async () => {
      let release!: () => void
      mockedFetch.mockImplementationOnce(
        () => new Promise((resolve) => (release = () => resolve(new Response('{"results":{}}', { status: 200 }))))
      )
      mockedFetch.mockResolvedValue(new Response('{"results":{}}', { status: 200 }))
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        maxQueueSize: 2,
        flushAt: 1,
        fetchRetryCount: 0,
        disableCompression: true,
      })
      const errors: CaptureError[] = []
      ph.on('error', (error) => errors.push(error))
      try {
        ph.capture({ distinctId: 'u', event: 'in-flight' })
        await vi.advanceTimersByTimeAsync(0)
        for (const event of ['dropped-1', 'dropped-2', 'kept-1', 'kept-2']) {
          ph.capture({ distinctId: 'u', event })
        }
        await vi.advanceTimersByTimeAsync(0)
        release()
        await ph.flush()

        expect(sentEvents(mockedFetch).map((event) => event.event)).toEqual(['in-flight', 'kept-1', 'kept-2'])
        expect(errors).toHaveLength(1)
        expect(errors[0].drops).toHaveLength(2)
        expect(errors[0].message).toContain('2 because the queue was full (2 events)')
      } finally {
        await ph.shutdown()
      }
    })
  })

  describe('beforeSend', () => {
    it('should allow events through when beforeSend returns the event', async () => {
      const beforeSendFn = vi.fn((event) => event)
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: beforeSendFn,
      })

      ph.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })
      await waitForFlushTimer()

      expect(beforeSendFn).toHaveBeenCalledTimes(1)
      expect(beforeSendFn).toHaveBeenCalledWith({
        distinctId: '123',
        event: 'test-event',
        properties: { foo: 'bar', $lib: 'posthog-node', $lib_version: '1.2.3', $geoip_disable: true, $is_server: true },
        options: {},
        groups: undefined,
        flags: undefined,
        sendFeatureFlags: undefined,
        timestamp: undefined,
        disableGeoip: undefined,
        uuid: undefined,
      })

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toHaveLength(1)
      expect(batchEvents![0]).toMatchObject({
        distinct_id: '123',
        event: 'test-event',
        properties: expect.objectContaining({ foo: 'bar' }),
      })
    })

    it('should drop events when beforeSend returns null', async () => {
      const beforeSendFn = vi.fn(() => null)
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: beforeSendFn,
      })

      ph.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })
      await waitForFlushTimer()

      expect(beforeSendFn).toHaveBeenCalledTimes(1)
      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
    })

    it('should support array of beforeSend functions', async () => {
      const beforeSend1 = vi.fn((event) => ({ ...event, properties: { ...event.properties, added1: true } }))
      const beforeSend2 = vi.fn((event) => ({ ...event, properties: { ...event.properties, added2: true } }))

      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: [beforeSend1, beforeSend2],
      })

      ph.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })
      await waitForFlushTimer()

      expect(beforeSend1).toHaveBeenCalledTimes(1)
      expect(beforeSend2).toHaveBeenCalledTimes(1)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toHaveLength(1)
      expect(batchEvents![0]).toMatchObject({
        distinct_id: '123',
        event: 'test-event',
        properties: expect.objectContaining({ foo: 'bar', added1: true, added2: true }),
      })
    })

    it('should stop processing if any beforeSend returns null', async () => {
      const beforeSend1 = vi.fn((event) => event)
      const beforeSend2 = vi.fn(() => null)
      const beforeSend3 = vi.fn((event) => event)

      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: [beforeSend1, beforeSend2, beforeSend3],
      })

      ph.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })
      await waitForFlushTimer()

      expect(beforeSend1).toHaveBeenCalledTimes(1)
      expect(beforeSend2).toHaveBeenCalledTimes(1)
      expect(beforeSend3).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
    })

    it('should fail closed when a beforeSend function throws', async () => {
      const error = new Error('beforeSend failed')
      const sentinel = vi.fn((event) => event)
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: [
          (event) => ({ ...event, properties: { ...event.properties, transformed: true } }),
          () => {
            throw error
          },
          sentinel,
        ],
      })
      // Debug stays off: the line is printed without it.
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      ph.capture({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })
      await waitForFlushTimer()

      expect(sentinel).not.toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(errorSpy).toHaveBeenCalledWith("[PostHog] Error in beforeSend function for event 'test-event' (Error)")
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(error.message)
      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
      errorSpy.mockRestore()
    })

    it('should work with captureImmediate', async () => {
      const beforeSendFn = vi.fn((event) => ({ ...event, event: 'modified-event' }))
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: beforeSendFn,
      })

      await ph.captureImmediate({ distinctId: '123', event: 'test-event', properties: { foo: 'bar' } })

      expect(beforeSendFn).toHaveBeenCalledTimes(1)
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toHaveLength(1)
      expect(batchEvents![0]).toMatchObject({
        distinct_id: '123',
        event: 'modified-event',
        properties: expect.objectContaining({ foo: 'bar' }),
      })
    })

    it.each([
      [
        'identify',
        async (ph: PostHog) => {
          ph.identify({ distinctId: '123', properties: { foo: 'bar' } })
          await waitForFlushTimer()
        },
        '$identify',
        '123',
        { $set: { foo: 'bar' }, beforeSend: true },
      ],
      [
        'identifyImmediate',
        (ph: PostHog) => ph.identifyImmediate({ distinctId: '123', properties: { foo: 'bar' } }),
        '$identify',
        '123',
        { $set: { foo: 'bar' }, beforeSend: true },
      ],
      [
        'groupIdentify',
        async (ph: PostHog) => {
          ph.groupIdentify({ groupType: 'posthog', groupKey: 'team-1', properties: { analytics: true } })
          await waitForFlushTimer()
        },
        '$groupidentify',
        '$posthog_team-1',
        {
          $group_type: 'posthog',
          $group_key: 'team-1',
          $group_set: { analytics: true },
          beforeSend: true,
        },
      ],
      [
        'groupIdentifyImmediate',
        (ph: PostHog) =>
          ph.groupIdentifyImmediate({ groupType: 'posthog', groupKey: 'team-1', properties: { analytics: true } }),
        '$groupidentify',
        '$posthog_team-1',
        {
          $group_type: 'posthog',
          $group_key: 'team-1',
          $group_set: { analytics: true },
          beforeSend: true,
        },
      ],
      [
        'alias',
        async (ph: PostHog) => {
          ph.alias({ distinctId: '123', alias: '1234' })
          await waitForFlushTimer()
        },
        '$create_alias',
        '123',
        { distinct_id: '123', alias: '1234', beforeSend: true },
      ],
      [
        'aliasImmediate',
        (ph: PostHog) => ph.aliasImmediate({ distinctId: '123', alias: '1234' }),
        '$create_alias',
        '123',
        { distinct_id: '123', alias: '1234', beforeSend: true },
      ],
    ] as Array<[string, (ph: PostHog) => Promise<void>, string, string, Record<string, any>]>)(
      'should run beforeSend for %s',
      async (_, send, expectedEvent, expectedDistinctId, expectedProperties) => {
        const beforeSendFn = vi.fn((event) => ({
          ...event,
          properties: { ...event?.properties, beforeSend: true },
        }))
        const ph = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          disableCompression: true,
          beforeSend: beforeSendFn,
        })

        await send(ph)

        expect(beforeSendFn).toHaveBeenCalledTimes(1)
        expect(beforeSendFn).toHaveBeenCalledWith(
          expect.objectContaining({
            distinctId: expectedDistinctId,
            event: expectedEvent,
          })
        )
        const batchEvents = getLastBatchEvents()
        expect(batchEvents).toHaveLength(1)
        expect(batchEvents![0]).toMatchObject({
          distinct_id: expectedDistinctId,
          event: expectedEvent,
          properties: expect.objectContaining(expectedProperties),
        })
      }
    )

    it.each([
      [
        'identify',
        async (ph: PostHog) => {
          ph.identify({ distinctId: '123', properties: { foo: 'bar' } })
          await waitForFlushTimer()
        },
      ],
      ['identifyImmediate', (ph: PostHog) => ph.identifyImmediate({ distinctId: '123', properties: { foo: 'bar' } })],
      [
        'groupIdentify',
        async (ph: PostHog) => {
          ph.groupIdentify({ groupType: 'posthog', groupKey: 'team-1', properties: { analytics: true } })
          await waitForFlushTimer()
        },
      ],
      [
        'groupIdentifyImmediate',
        (ph: PostHog) =>
          ph.groupIdentifyImmediate({ groupType: 'posthog', groupKey: 'team-1', properties: { analytics: true } }),
      ],
      [
        'alias',
        async (ph: PostHog) => {
          ph.alias({ distinctId: '123', alias: '1234' })
          await waitForFlushTimer()
        },
      ],
      ['aliasImmediate', (ph: PostHog) => ph.aliasImmediate({ distinctId: '123', alias: '1234' })],
    ] as Array<[string, (ph: PostHog) => Promise<void>]>)(
      'should drop %s when beforeSend returns null',
      async (_, send) => {
        const beforeSendFn = vi.fn(() => null)
        const ph = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          disableCompression: true,
          beforeSend: beforeSendFn,
        })

        await send(ph)

        expect(beforeSendFn).toHaveBeenCalledTimes(1)
        expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
      }
    )

    it.each([
      [
        'identify',
        async (ph: PostHog) => {
          ph.identify({ distinctId: '123', properties: { foo: 'bar' } })
          await waitForFlushTimer()
        },
        '$identify',
        'session-123',
      ],
      [
        'groupIdentify',
        async (ph: PostHog) => {
          ph.groupIdentify({ groupType: 'posthog', groupKey: 'team-1', properties: { analytics: true } })
          await waitForFlushTimer()
        },
        '$groupidentify',
        undefined,
      ],
      [
        'alias',
        async (ph: PostHog) => {
          ph.alias({ distinctId: '123', alias: '1234' })
          await waitForFlushTimer()
        },
        '$create_alias',
        'session-123',
      ],
    ] as Array<[string, (ph: PostHog) => Promise<void>, string, string | undefined]>)(
      'should add registered and context properties to %s',
      async (_, send, expectedEvent, expectedSessionId) => {
        const ph = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          disableCompression: true,
          beforeSend: (event) => event,
        })
        ph.register({ registered_prop: 'registered_value' })

        await ph.withContext({ properties: { context_prop: 'context_value' }, sessionId: 'session-123' }, () =>
          send(ph)
        )

        const batchEvents = getLastBatchEvents()
        expect(batchEvents![0]).toMatchObject({ event: expectedEvent })
        expect(batchEvents![0].properties).toMatchObject({
          registered_prop: 'registered_value',
          context_prop: 'context_value',
        })
        expect(batchEvents![0].properties.$session_id).toBe(expectedSessionId)
      }
    )

    it('should log when event is dropped in debug mode', async () => {
      const beforeSendFn = vi.fn(() => null)
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        beforeSend: beforeSendFn,
      })
      ph.debug(true)

      ph.capture({ distinctId: '123', event: 'test-event' })
      await waitForFlushTimer()

      expect(logSpy).toHaveBeenCalledWith('[PostHog]', "Event 'test-event' was rejected in beforeSend function")
      logSpy.mockRestore()
    })

    describe('5.x option names', () => {
      beforeEach(() => {
        _resetDeprecationWarningsForTests()
      })

      it('runs a before_send hook and logs once that the name is deprecated', async () => {
        const options: PostHogOptions = {
          host: 'http://example.com',
          fetchRetryCount: 0,
          disableCompression: true,
          before_send: (event) => {
            if (event.event === 'sensitive') {
              return null
            }
            delete event.properties?.email
            return event
          },
        }
        const ph = new PostHog('TEST_API_KEY', options)
        new PostHog('TEST_API_KEY', options)

        ph.capture({ distinctId: '123', event: 'with-email', properties: { email: 'a@b.c', plan: 'pro' } })
        ph.capture({ distinctId: '123', event: 'sensitive' })
        await waitForFlushTimer()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents!.map((event) => event.event)).toEqual(['with-email'])
        expect(batchEvents![0].properties).not.toHaveProperty('email')
        expect(batchEvents![0].properties).toHaveProperty('plan', 'pro')
        expect(errorSpy.mock.calls.filter((call) => String(call[0]).includes('before_send'))).toEqual([
          [
            '[PostHog] `before_send` is deprecated: use `beforeSend` instead. The old name will be removed in the next major version.',
          ],
        ])
      })

      it('uses beforeSend when both names are set', async () => {
        const oldHook = vi.fn((event) => event)
        const newHook = vi.fn((event) => event)
        const ph = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          disableCompression: true,
          before_send: oldHook,
          beforeSend: newHook,
        })

        ph.capture({ distinctId: '123', event: 'test-event' })
        await waitForFlushTimer()

        expect(newHook).toHaveBeenCalledTimes(1)
        expect(oldHook).not.toHaveBeenCalled()
        expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining('before_send'))
      })

      it('maps the other renamed options to their camelCase names', () => {
        const ph = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          custom_blocked_useragents: ['MyCustomBot'],
          disable_capture_url_hashes: true,
          __preview_capture_bot_pageviews: true,
        })

        expect(ph.options.customBlockedUserAgents).toEqual(['MyCustomBot'])
        expect(ph.options.disableCaptureUrlHashes).toBe(true)
        expect(ph.options.__previewCaptureBotPageviews).toBe(true)
      })
    })
  })

  describe('flush coalescing', () => {
    it('coalesces threshold-triggered flushes while fetch is failing', async () => {
      const rejectFetch: Array<(err: Error) => void> = []
      mockedFetch.mockImplementation(() => new Promise((_, reject) => rejectFetch.push(reject)) as any)

      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        flushAt: 2,
        disableCompression: true,
      })

      try {
        for (let i = 0; i < 20; i++) {
          ph.capture({ event: `offline-event-${i}`, distinctId: '123' })
        }

        await vi.advanceTimersByTimeAsync(0)
        expect(mockedFetch).toHaveBeenCalledTimes(1)
        const firstBatch = sentEvents(mockedFetch).map((event) => event.uuid)
        expect(firstBatch).toHaveLength(20)

        // A network failure keeps the batch, so the one coalesced follow-up flush resends it.
        rejectFetch.shift()!(new Error('network down'))
        await vi.advanceTimersByTimeAsync(0)
        expect(mockedFetch).toHaveBeenCalledTimes(2)
        expect(
          sentEvents(mockedFetch)
            .slice(20)
            .map((event) => event.uuid)
        ).toEqual(firstBatch)

        // More captures while that resend is in flight still coalesce into a single follow-up.
        ph.capture({ event: 'offline-event-20', distinctId: '123' })
        ph.capture({ event: 'offline-event-21', distinctId: '123' })
        await vi.advanceTimersByTimeAsync(0)
        expect(mockedFetch).toHaveBeenCalledTimes(2)
        rejectFetch.shift()!(new Error('network down'))
        await vi.advanceTimersByTimeAsync(0)
        expect(mockedFetch).toHaveBeenCalledTimes(3)
      } finally {
        mockedFetch.mockResolvedValue(new Response('{}', { status: 200 }))
        for (const reject of rejectFetch) {
          reject(new Error('network down'))
        }
        await ph.shutdown()
      }
    })
  })

  describe('shutdown', () => {
    beforeEach(() => {
      mockedFetch.mockImplementation(async () => {
        // simulate network delay
        await wait(500)

        return Promise.resolve(v1Response())
      })

      vi.useRealTimers()
    })

    afterEach(() => {
      vi.useFakeTimers()
    })

    it('clears feature flag call dedupe state on shutdown', async () => {
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        flushAt: 1,
        disableCompression: true,
      })

      ;(ph as any).distinctIdHasSentFlagCalls = { user: new Set(['flag_true']) }
      await ph.shutdown()

      expect((ph as any).distinctIdHasSentFlagCalls).toEqual({})
    })

    it('should shutdown cleanly', async () => {
      vi.useFakeTimers()
      let finishRequest!: (response: Response) => void
      mockedFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (finishRequest = resolve)))
      mockedFetch.mockResolvedValue(new Response('{}', { status: 200 }))
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        flushAt: 1,
        disableCompression: true,
      })
      let flushSettled = false
      let shutdownSettled = false
      ph.capture({ event: 'test-event-1', distinctId: '123' })
      const flushPromise = ph.flush().then(() => {
        flushSettled = true
      })
      await vi.advanceTimersByTimeAsync(0)
      ph.capture({ event: 'test-event-2', distinctId: '123' })
      const shutdownPromise = ph.shutdown().then(() => {
        shutdownSettled = true
      })
      ph.capture({ event: 'test-event-3', distinctId: '123' })

      try {
        await vi.advanceTimersByTimeAsync(0)
        expect(mockedFetch).toHaveBeenCalledTimes(1)
        expect(flushSettled).toBe(false)
        expect(shutdownSettled).toBe(false)
      } finally {
        finishRequest(new Response('{}', { status: 200 }))
        await Promise.all([flushPromise, shutdownPromise])
      }
      expect(flushSettled).toBe(true)
      expect(shutdownSettled).toBe(true)
      expect(sentEvents(mockedFetch)).toMatchObject([
        { event: 'test-event-1' },
        { event: 'test-event-2' },
        { event: 'test-event-3' },
      ])
    })

    it('should shutdown cleanly with pending capture flag promises', async () => {
      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        flushAt: 4,
        disableCompression: true,
      })
      ph.debug(true)

      for (let i = 0; i < 10; i++) {
        ph.capture({ event: 'test-event', distinctId: `${i}`, sendFeatureFlags: true })
      }

      await ph.shutdown()
      // shutdown waits for all pending capture preparation, so every event is sent
      const batchEvents = sentEvents(mockedFetch)
      expect(batchEvents.map((event) => event.distinct_id)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])
      expect(batchEvents[batchEvents.length - 1]).toMatchObject({
        // last event in batch
        distinct_id: '9',
        event: 'test-event',
        properties: {
          $lib: 'posthog-node',
          $lib_version: '1.2.3',
          $geoip_disable: true,
        },
        timestamp: expect.any(String),
      })
      expect(10).toEqual(logSpy.mock.calls.filter((call) => call[1].includes('capture')).length)
    })
  })

  describe('request timeout', () => {
    beforeEach(() => {
      vi.useRealTimers()
    })

    afterEach(() => {
      vi.useFakeTimers()
    })

    it('should abort a slow fetch after requestTimeout', async () => {
      // A fetch that hangs forever but respects the AbortSignal — just like a real
      // server that never responds. When our AbortController fires, the signal's
      // abort event rejects the promise, mimicking real fetch abort behavior.
      const hangingFetch = vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
        return new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(new DOMException('The operation was aborted', 'AbortError'))
            return
          }
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'))
          })
        })
      })

      const ph = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetch: hangingFetch as any,
        fetchRetryCount: 0,
        flushAt: 100, // high value so capture() doesn't auto-flush
        flushInterval: 0,
        requestTimeout: 10,
        disableCompression: true,
      })

      const errors: any[] = []
      ph.on('error', (err: any) => errors.push(err))

      ph.capture({ event: 'test-event', distinctId: '123' })

      // shutdown() waits for capture preparation, then flushes. The capture sender aborts the
      // hanging request after requestTimeout; with no HTTP response the event stays queued, and
      // shutdown reports it as unsent when it ends.
      await ph.shutdown()

      expect(hangingFetch).toHaveBeenCalledTimes(1)
      expect(hangingFetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeInstanceOf(CaptureError)
      expect(errors[0].endpoint).toBe('/i/v1/analytics/events')
      expect(errors[0].retryExhausted).toHaveLength(1)
      expect(errors[0].message).toContain('still queued when shutdown ended')
    }, 10000)
  })

  describe('groupIdentify', () => {
    it('should identify group with unique id', async () => {
      posthog.groupIdentify({ groupType: 'posthog', groupKey: 'team-1', properties: { analytics: true } })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '$posthog_team-1',
          event: '$groupidentify',
          properties: {
            $group_type: 'posthog',
            $group_key: 'team-1',
            $group_set: { analytics: true },
            $lib: 'posthog-node',
            $geoip_disable: true,
          },
        },
      ])
    })

    it('should allow passing optional distinctID to identify group', async () => {
      posthog.groupIdentify({
        groupType: 'posthog',
        groupKey: 'team-1',
        properties: { analytics: true },
        distinctId: '123',
      })
      await waitForFlushTimer()
      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toMatchObject([
        {
          distinct_id: '123',
          event: '$groupidentify',
          properties: {
            $group_type: 'posthog',
            $group_key: 'team-1',
            $group_set: { analytics: true },
            $lib: 'posthog-node',
            $geoip_disable: true,
          },
        },
      ])
    })

    it.each([
      ['generated distinct_id', undefined, '$posthog_team-1'],
      ['custom distinctId', '123', '123'],
    ] as Array<[string, string | undefined, string]>)(
      'should await the network request when groupIdentifyImmediate is awaited with %s',
      async (_, distinctId, expectedDistinctId) => {
        expect(mockedFetch).toHaveBeenCalledTimes(0)

        let finishRequest!: (response: Response) => void
        mockedFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (finishRequest = resolve)))
        let settled = false
        const identify = posthog
          .groupIdentifyImmediate({
            groupType: 'posthog',
            groupKey: 'team-1',
            properties: { analytics: true },
            ...(distinctId ? { distinctId } : {}),
          })
          .then(() => {
            settled = true
          })

        try {
          await vi.advanceTimersByTimeAsync(0)
          expect(mockedFetch).toHaveBeenCalledTimes(1)
          expect(settled).toBe(false)
        } finally {
          finishRequest(new Response('{}', { status: 200 }))
        }
        await identify
        expect(settled).toBe(true)

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]?.distinct_id).toBe(expectedDistinctId)
        expect(batchEvents).toMatchObject([
          {
            distinct_id: expectedDistinctId,
            event: '$groupidentify',
            properties: {
              $group_type: 'posthog',
              $group_key: 'team-1',
              $group_set: { analytics: true },
              $lib: 'posthog-node',
              $geoip_disable: true,
            },
          },
        ])
      }
    )
  })

  describe('feature flags', () => {
    beforeEach(() => {
      const mockFeatureFlags = {
        'feature-1': true,
        'feature-2': true,
        'feature-variant': 'variant',
        'disabled-flag': false,
        'feature-array': true,
      }

      // these are stringified in apiImplementation
      const mockFeatureFlagPayloads = {
        'feature-1': { color: 'blue' },
        'feature-variant': 2,
        'feature-array': [1],
      }

      const multivariateFlag = {
        id: 1,
        name: 'Beta Feature',
        key: 'beta-feature-local',
        active: true,
        rollout_percentage: 100,
        filters: {
          groups: [
            {
              properties: [{ key: 'email', type: 'person', value: 'test@posthog.com', operator: 'exact' }],
              rollout_percentage: 100,
            },
            {
              rollout_percentage: 50,
            },
          ],
          multivariate: {
            variants: [
              { key: 'first-variant', name: 'First Variant', rollout_percentage: 50 },
              { key: 'second-variant', name: 'Second Variant', rollout_percentage: 25 },
              { key: 'third-variant', name: 'Third Variant', rollout_percentage: 25 },
            ],
          },
          payloads: { 'first-variant': 'some-payload', 'third-variant': JSON.stringify({ a: 'json' }) },
        },
      }
      const basicFlag = {
        id: 1,
        name: 'Beta Feature',
        key: 'person-flag',
        active: true,
        filters: {
          groups: [
            {
              properties: [
                {
                  key: 'region',
                  operator: 'exact',
                  value: ['USA'],
                  type: 'person',
                },
              ],
              rollout_percentage: 100,
            },
          ],
          payloads: { true: '300' },
        },
      }
      const falseFlag = {
        id: 1,
        name: 'Beta Feature',
        key: 'false-flag',
        active: true,
        filters: {
          groups: [
            {
              properties: [],
              rollout_percentage: 0,
            },
          ],
          payloads: { true: '300' },
        },
      }

      const arrayFlag = {
        id: 5,
        name: 'Beta Feature',
        key: 'feature-array',
        active: true,
        filters: {
          groups: [
            {
              properties: [],
              rollout_percentage: 100,
            },
          ],
          payloads: { true: JSON.stringify([1]) },
        },
      }

      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: mockFeatureFlags,
          flagsPayloads: mockFeatureFlagPayloads,
          localFlags: { flags: [multivariateFlag, basicFlag, falseFlag, arrayFlag] },
        })
      )

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
      })
    })

    it('should do getFeatureFlag', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      await expect(posthog.getFeatureFlag('feature-variant', '123', { groups: { org: '123' } })).resolves.toEqual(
        'variant'
      )
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":true') })
      )
    })

    it('should do isFeatureEnabled', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      await expect(posthog.isFeatureEnabled('feature-1', '123', { groups: { org: '123' } })).resolves.toEqual(true)
      await expect(posthog.isFeatureEnabled('feature-4', '123', { groups: { org: '123' } })).resolves.toEqual(undefined)
      expect(mockedFetch).toHaveBeenCalledTimes(2)
    })

    it('captures feature flags when no personal API key is present', async () => {
      mockedFetch.mockClear()
      mockedFetch.mockClear()
      expect(mockedFetch).toHaveBeenCalledTimes(0)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        flushAt: 1,
        fetchRetryCount: 0,
        disableCompression: true,
      })

      posthog.capture({
        distinctId: 'distinct_id',
        event: 'node test event',
        sendFeatureFlags: true,
      })

      vi.runOnlyPendingTimers()
      await waitForPromises()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST' })
      )

      expect(getLastBatchEvents()?.[0]).toEqual(
        expect.objectContaining({
          distinct_id: 'distinct_id',
          event: 'node test event',
          properties: expect.objectContaining({
            $active_feature_flags: ['feature-1', 'feature-2', 'feature-array', 'feature-variant'],
            '$feature/feature-1': true,
            '$feature/feature-2': true,
            '$feature/feature-array': true,
            '$feature/feature-variant': 'variant',
            $lib: 'posthog-node',
            $lib_version: '1.2.3',
            $geoip_disable: true,
          }),
        })
      )

      // no calls to `/local_evaluation`

      expect(mockedFetch).not.toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":true') })
      )
    })

    it.each([98, 4999, -1, -Infinity])(
      'raises featureFlagsPollingInterval %s to the 5000ms minimum with a warning',
      async (featureFlagsPollingInterval) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          featureFlagsPollingInterval,
          disableCompression: true,
        })

        expect(posthog.options.featureFlagsPollingInterval).toEqual(5000)
        const intervalWarnings = warnSpy.mock.calls.filter(([line]) =>
          String(line).includes('featureFlagsPollingInterval')
        )
        expect(intervalWarnings).toEqual([
          [
            `[PostHog] featureFlagsPollingInterval ${featureFlagsPollingInterval}ms is below the minimum, so it was raised to 5000ms. Set it to 0 or null to disable automatic polling.`,
          ],
        ])
        warnSpy.mockRestore()
      }
    )

    it.each([365 * 24 * 60 * 60 * 1000, Infinity])(
      'caps featureFlagsPollingInterval %s above the setTimeout limit with a warning',
      async (featureFlagsPollingInterval) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          featureFlagsPollingInterval,
          disableCompression: true,
        })

        expect(posthog.options.featureFlagsPollingInterval).toEqual(2147483647)
        const intervalWarnings = warnSpy.mock.calls.filter(([line]) =>
          String(line).includes('featureFlagsPollingInterval')
        )
        expect(intervalWarnings).toEqual([
          [
            `[PostHog] featureFlagsPollingInterval ${featureFlagsPollingInterval}ms is above the maximum timer delay, so it was lowered to 2147483647ms. Set it to 0 or null to disable automatic polling.`,
          ],
        ])
        warnSpy.mockRestore()
      }
    )

    it.each([
      [undefined, 30000],
      [NaN, 30000],
      [5000, 5000],
    ])('resolves featureFlagsPollingInterval %s to %s without a warning', async (input, expected) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        featureFlagsPollingInterval: input,
        disableCompression: true,
      })

      expect(posthog.options.featureFlagsPollingInterval).toEqual(expected)
      expect(warnSpy.mock.calls.filter(([line]) => String(line).includes('featureFlagsPollingInterval'))).toEqual([])
      warnSpy.mockRestore()
    })

    it.each([0, null])(
      'logs one warning that automatic polling is disabled when featureFlagsPollingInterval is %s',
      async (featureFlagsPollingInterval) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          featureFlagsPollingInterval,
          disableCompression: true,
        })

        expect(posthog.options.featureFlagsPollingInterval).toBeNull()
        expect(warnSpy.mock.calls.filter(([line]) => String(line).includes('featureFlagsPollingInterval'))).toEqual([
          [
            '[PostHog] Automatic feature flag definition polling is disabled (featureFlagsPollingInterval is 0 or null). Definitions refresh only when you call reloadFeatureFlags().',
          ],
        ])
        warnSpy.mockRestore()
      }
    )

    it('should trim whitespace-sensitive api keys and host during initialization', async () => {
      posthog = new PostHog('  TEST_API_KEY\n', {
        host: '  http://example.com\t ',
        fetchRetryCount: 0,
        personalApiKey: '  TEST_PERSONAL_API_KEY\t ',
        disableCompression: true,
      })

      expect(posthog.apiKey).toEqual('TEST_API_KEY')
      expect(posthog.host).toEqual('http://example.com')
      expect(posthog.options.personalApiKey).toEqual('TEST_PERSONAL_API_KEY')
    })

    it.each([
      { name: 'resolves secretKey into the personal api key', keyOption: { secretKey: 'TEST_SECRET_KEY' } },
      { name: 'accepts a project secret API key', keyOption: { secretKey: 'phs_abc123' } },
      { name: 'accepts a personal API key via secretKey', keyOption: { secretKey: 'phx_abc123' } },
      {
        name: 'still accepts the deprecated personalApiKey alias',
        keyOption: { personalApiKey: 'TEST_PERSONAL_API_KEY' },
      },
    ])('$name', async ({ keyOption }) => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        ...keyOption,
        disableCompression: true,
      })

      expect(posthog.options.personalApiKey).toEqual(Object.values(keyOption)[0])
    })

    it('prefers secretKey over personalApiKey when both are set', async () => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        secretKey: 'TEST_SECRET_KEY',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        disableCompression: true,
      })

      expect(posthog.options.personalApiKey).toEqual('TEST_SECRET_KEY')
    })

    it.each([
      ['an empty key', '  ', 'No project API key was passed'],
      ['a personal key', 'phx_SECRET_PERSONAL_KEY', 'A personal API key ("phx_...") was passed'],
    ])('disables the client and logs one error for %s', async (_name, apiKey, reason) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockedFetch.mockClear()

      posthog = new PostHog(apiKey, { host: 'http://example.com', flushAt: 1, flushInterval: 0 })
      posthog.capture({ distinctId: 'user', event: 'disabled-event' })
      await waitForPromises()

      expect(posthog.isDisabled).toBe(true)
      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
      const keyErrors = errorSpy.mock.calls.filter(([line]) => String(line).includes('so the client is disabled'))
      expect(keyErrors).toHaveLength(1)
      expect(keyErrors[0][0]).toContain(reason)
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('SECRET_PERSONAL_KEY')
      errorSpy.mockRestore()
    })

    it('should not start local evaluation polling or fetch flags when api key is missing', async () => {
      mockedFetch.mockClear()

      posthog = new PostHog('  \n\t ', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        featureFlagsPollingInterval: 100,
        disableCompression: true,
      })

      await waitForPromises()
      vi.runOnlyPendingTimers()
      await waitForPromises()

      expect(posthog.isDisabled).toEqual(true)
      expect(await posthog.getFeatureFlag('feature-1', 'distinct_id')).toBeUndefined()
      expect(await posthog.getAllFlagsAndPayloads('distinct_id')).toEqual({
        featureFlags: {},
        featureFlagPayloads: {},
      })
      expect((await posthog.evaluateFlags('distinct_id')).keys).toEqual([])

      posthog.capture({ distinctId: 'distinct_id', event: 'node test event', sendFeatureFlags: true })
      await posthog.captureImmediate({
        distinctId: 'distinct_id',
        event: 'node immediate event',
        sendFeatureFlags: true,
      })
      await waitForPromises()
      vi.runOnlyPendingTimers()
      await waitForPromises()

      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it.each(['secretKey', 'personalApiKey'])(
      'explains how to configure server-only credentials when a project key is passed as %s',
      (keyOption) => {
        expect(() => {
          new PostHog('TEST_API_KEY', {
            host: 'http://example.com',
            fetchRetryCount: 0,
            [keyOption]: 'phc_abc123',
            featureFlagsPollingInterval: 100,
            disableCompression: true,
          })
        }).toThrowError(
          new Error(
            'A project API key ("phc_...") was provided as secretKey or personalApiKey. Pass the project API key as the first constructor argument. For local evaluation, set secretKey (or the deprecated personalApiKey alias) to a server-only Project Secret API Key ("phs_...") or Personal API Key ("phx_...") with feature flag read access.'
          )
        )
        expect(mockedFetch).not.toHaveBeenCalled()
      }
    )

    it.each(['loaded', 'empty'])(
      'does not automatically enrich capture events with %s local definitions',
      async (definitions) => {
        if (definitions === 'empty') {
          mockedFetch.mockImplementation(
            apiImplementation({ decideFlags: { a: false, b: 'true' }, flagsPayloads: {}, localFlags: { flags: [] } })
          )
        }
        mockedFetch.mockClear()
        expect(mockedFetch).toHaveBeenCalledTimes(0)

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        vi.runOnlyPendingTimers()
        await waitForPromises()

        posthog.capture({
          distinctId: 'distinct_id',
          event: 'node test event',
        })

        expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)

        vi.runOnlyPendingTimers()

        await waitForPromises()
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

        expect(getLastBatchEvents()?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'distinct_id',
            event: 'node test event',
            properties: expect.objectContaining({
              $lib: 'posthog-node',
              $lib_version: '1.2.3',
              $geoip_disable: true,
            }),
          })
        )
        // Should NOT have automatic flag enrichment
        expect(
          Object.prototype.hasOwnProperty.call(getLastBatchEvents()?.[0].properties, '$feature/beta-feature-local')
        ).toBe(false)
        expect(
          Object.prototype.hasOwnProperty.call(getLastBatchEvents()?.[0].properties, '$feature/beta-feature')
        ).toBe(false)
        expect(
          Object.prototype.hasOwnProperty.call(getLastBatchEvents()?.[0].properties, '$active_feature_flags')
        ).toBe(false)

        await posthog.shutdown()
      }
    )

    it('captures feature flags with same geoip setting as capture', async () => {
      mockedFetch.mockClear()
      mockedFetch.mockClear()
      expect(mockedFetch).toHaveBeenCalledTimes(0)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        flushAt: 1,
        fetchRetryCount: 0,
        disableCompression: true,
      })

      posthog.capture({
        distinctId: 'distinct_id',
        event: 'node test event',
        sendFeatureFlags: true,
        disableGeoip: false,
      })

      await waitForFlushTimer()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":false') })
      )

      expect(getLastBatchEvents()?.[0].properties).toEqual({
        $active_feature_flags: ['feature-1', 'feature-2', 'feature-array', 'feature-variant'],
        '$feature/feature-1': true,
        '$feature/feature-2': true,
        '$feature/feature-array': true,
        '$feature/disabled-flag': false,
        '$feature/feature-variant': 'variant',
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
        $geoip_disable: false,
        $is_server: true,
      })

      // no calls to `/local_evaluation`

      expect(mockedFetch).not.toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    describe('sendFeatureFlags with property overrides', () => {
      let digestSpy: vi.SpyInstance

      beforeEach(() => {
        const mockDecideFlags = {
          'basic-flag': true,
          'person-property-flag': false,
          'group-property-flag': false,
        }

        const basicFlag = {
          id: 1,
          name: 'Basic Flag',
          key: 'basic-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        }

        const personPropertyFlag = {
          id: 2,
          name: 'Person Property Flag',
          key: 'person-property-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [
                  {
                    key: 'plan',
                    operator: 'exact',
                    value: 'premium',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        }

        const groupPropertyFlag = {
          id: 3,
          name: 'Group Property Flag',
          key: 'group-property-flag',
          active: true,
          filters: {
            aggregation_group_type_index: 0,
            groups: [
              {
                properties: [
                  {
                    key: 'size',
                    operator: 'exact',
                    value: 'large',
                    type: 'group',
                  },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        }

        const inconclusiveFlag = {
          id: 4,
          name: 'Inconclusive Flag',
          key: 'inconclusive-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [
                  {
                    key: 'missing_property',
                    operator: 'exact',
                    value: 'value',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        }

        mockedFetch.mockImplementation(
          apiImplementation({
            decideFlags: mockDecideFlags,
            flagsPayloads: {},
            localFlags: {
              flags: [basicFlag, personPropertyFlag, groupPropertyFlag, inconclusiveFlag],
              group_type_mapping: { 0: 'organization' },
            },
          })
        )
        // a slow CI runner answers the definitions request after the tests' fixed waits; delaying it
        // here makes a test that does not wait for local evaluation fail every time, not now and then
        const apiImplementationWithoutDelay = mockedFetch.getMockImplementation()!
        mockedFetch.mockImplementation(async (url: any, opts: any) => {
          if (String(url).includes('flags/definitions')) {
            await waitWithRealTimers(50)
          }
          return apiImplementationWithoutDelay(url, opts)
        })

        // Local evaluation uses asynchronous Web Crypto hashing, which can outlast a flush timer tick.
        const digest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle)
        digestSpy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (...args) => {
          await waitWithRealTimers(50)
          return digest(...args)
        })
      })

      afterEach(() => {
        digestSpy.mockRestore()
      })

      it('should fallback to remote evaluation when no local evaluation is available and onlyEvaluateLocally is not specified', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          disableCompression: true,
        })

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            personProperties: {
              plan: 'premium',
            },
            groupProperties: {
              organization: { size: 'large' },
            },
          },
        })

        await waitForFlushTimer()

        // Should make remote flags call
        expect(mockedFetch).toHaveBeenCalledWith(
          'http://example.com/flags/?v=4',
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"plan":"premium"'),
          })
        )

        // Should not make local evaluation call
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyLocalEvalCall)

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              '$feature/basic-flag': true,
              '$feature/person-property-flag': false,
              '$feature/group-property-flag': false,
            }),
          })
        )
      })

      it('should use local evaluation when available and include property overrides', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            personProperties: {
              plan: 'premium',
            },
            groupProperties: {
              organization: { size: 'large' },
            },
          },
          groups: { organization: 'org123' },
        })

        await posthog.flush()

        // Should make local evaluation call during initialization
        expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)

        // Should not make remote flags call
        expect(mockedFetch).not.toHaveBeenCalledWith(
          'http://example.com/flags/?v=4',
          expect.objectContaining({ method: 'POST' })
        )

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              // Should include locally evaluated flags that matched based on property overrides
              '$feature/basic-flag': true,
              '$feature/person-property-flag': true, // Should be true because plan=premium override
            }),
          })
        )
      })

      it('should work with explicit person properties and preserve event properties', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            personProperties: {
              plan: 'premium',
            },
          },
          properties: {
            plan: 'premium',
            tier: 'gold',
            '$feature/existing_flag': 'value', // Should be passed through
            $lib: 'posthog-node', // Should be passed through
            numericValue: 123,
            booleanValue: true,
          },
        })

        await posthog.flush()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            properties: expect.objectContaining({
              plan: 'premium',
              tier: 'gold',
              '$feature/existing_flag': 'value',
              $lib: 'posthog-node',
              numericValue: 123,
              booleanValue: true,
              '$feature/person-property-flag': true, // Should match due to explicit plan=premium
            }),
          })
        )
      })

      it('should work with explicit group properties', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            personProperties: {
              plan: 'basic',
            },
            groupProperties: {
              organization: {
                size: 'large',
                employees: 50,
                region: 'US',
              },
            },
          },
          groups: { organization: 'org123' },
        })

        await posthog.flush()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            properties: expect.objectContaining({
              '$feature/group-property-flag': true, // Should match due to explicit organization.size=large
              '$feature/person-property-flag': false, // Should not match because plan=basic
            }),
          })
        )
      })

      it('preserves supplied flag-call metadata when explicitly enriching the event', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

        posthog.capture({
          distinctId: 'user123',
          event: '$feature_flag_called',
          sendFeatureFlags: true,
          properties: {
            plan: 'premium',
            $feature_flag: 'test-flag',
            $feature_flag_response: true,
          },
        })

        await posthog.flush()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: '$feature_flag_called',
            properties: expect.objectContaining({
              plan: 'premium',
              $feature_flag: 'test-flag',
              $feature_flag_response: true,
              '$feature/basic-flag': true,
            }),
          })
        )
        expect(batchEvents).toHaveLength(1)
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      })

      it('does not enrich events when sendFeatureFlags is false', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: false,
          properties: {
            plan: 'premium',
          },
        })

        await waitForFlushTimer()

        // Should only make local evaluation call during initialization, not for capture
        expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)

        // Should not make remote flags call
        expect(mockedFetch).not.toHaveBeenCalledWith(
          'http://example.com/flags/?v=4',
          expect.objectContaining({ method: 'POST' })
        )

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              plan: 'premium',
            }),
          })
        )
        expect(
          Object.keys(batchEvents![0].properties).filter(
            (key) => key.startsWith('$feature/') || key === '$active_feature_flags'
          )
        ).toEqual([])
      })

      it('should work with captureImmediate', async () => {
        mockedFetch.mockClear()

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

        await posthog.captureImmediate({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            personProperties: {
              plan: 'premium',
            },
            groupProperties: {
              organization: { size: 'large' },
            },
          },
          groups: { organization: 'org123' },
        })

        // Should make local evaluation call
        expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)

        // Should make immediate batch call
        expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.objectContaining({ method: 'POST' }))

        expect(sentEvents(mockedFetch)[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              '$feature/person-property-flag': true,
              '$feature/group-property-flag': true,
            }),
          })
        )
      })

      it('should fallback to remote evaluation when local evaluation has no flags defined and onlyEvaluateLocally is not specified', async () => {
        mockedFetch.mockClear()

        // Set up a client with no local flags but remote flags available
        mockedFetch.mockImplementation(
          apiImplementation({
            decideFlags: { 'remote-flag': true },
            flagsPayloads: {},
            localFlags: { flags: [] }, // No local flags available
          })
        )

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(false)

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            personProperties: {
              plan: 'premium',
            },
          },
        })

        await waitForFlushTimer()

        // Should make local evaluation call during initialization
        expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)

        // Should make remote flags call since local evaluation has no flags
        expect(mockedFetch).toHaveBeenCalledWith(
          'http://example.com/flags/?v=4',
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"plan":"premium"'),
          })
        )

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              '$feature/remote-flag': true,
            }),
          })
        )
      })
    })

    describe('sendFeatureFlags with enhanced API', () => {
      beforeEach(() => {
        const mockDecideFlags = {
          'basic-flag': true,
          'person-property-flag': false,
          'group-property-flag': false,
        }

        const basicFlag = {
          id: 1,
          name: 'Basic Flag',
          key: 'basic-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        }

        const personPropertyFlag = {
          id: 2,
          name: 'Person Property Flag',
          key: 'person-property-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [
                  {
                    key: 'plan',
                    operator: 'exact',
                    value: 'premium',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        }

        const groupPropertyFlag = {
          id: 3,
          name: 'Group Property Flag',
          key: 'group-property-flag',
          active: true,
          filters: {
            aggregation_group_type_index: 0,
            groups: [
              {
                properties: [
                  {
                    key: 'tier',
                    operator: 'exact',
                    value: 'enterprise',
                    type: 'group',
                  },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        }

        mockedFetch.mockImplementation(
          apiImplementation({
            decideFlags: mockDecideFlags,
            localFlags: {
              flags: [basicFlag, personPropertyFlag, groupPropertyFlag],
              group_type_mapping: { 0: 'organization' },
            },
          })
        )
      })

      it('waits for hashing before flushing explicit personProperties in sendFeatureFlags options', async () => {
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        let releaseHash!: () => void
        const hashGate = new Promise<void>((resolve) => {
          releaseHash = resolve
        })
        // Route hashing through WebCrypto so its async digest can hold the evaluation open.
        const builtinSpy = vi.spyOn(process, 'getBuiltinModule').mockReturnValue(undefined)
        const digest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle)
        const digestSpy = vi.spyOn(globalThis.crypto.subtle, 'digest')
        const hashStarted = new Promise<void>((resolve) => {
          digestSpy.mockImplementation(async (...args) => {
            resolve()
            await hashGate
            return digest(...args)
          })
        })

        try {
          posthog.capture({
            distinctId: 'user123',
            event: 'test event',
            sendFeatureFlags: {
              onlyEvaluateLocally: true,
              personProperties: {
                plan: 'premium',
              },
            },
            properties: {
              foo: 'bar',
            },
          })

          let flushFinished = false
          const flushing = posthog.flush().then(() => {
            flushFinished = true
          })
          await hashStarted
          await vi.advanceTimersByTimeAsync(0)
          expect(flushFinished).toBe(false)
          expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.objectContaining({ method: 'POST' }))

          releaseHash()
          await flushing

          const batchEvents = getLastBatchEvents()
          expect(batchEvents?.[0]).toEqual(
            expect.objectContaining({
              distinct_id: 'user123',
              event: 'test event',
              properties: expect.objectContaining({
                foo: 'bar',
                '$feature/basic-flag': true,
                '$feature/person-property-flag': true,
                $active_feature_flags: ['basic-flag', 'person-property-flag'],
              }),
            })
          )
        } finally {
          releaseHash()
          digestSpy.mockRestore()
          builtinSpy.mockRestore()
        }
      })

      it('should work with explicit groupProperties in sendFeatureFlags options', async () => {
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          groups: { organization: 'org123' },
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            groupProperties: {
              organization: {
                tier: 'enterprise',
              },
            },
          },
          properties: {
            foo: 'bar',
          },
        })

        await posthog.flush()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              foo: 'bar',
              '$feature/basic-flag': true,
              '$feature/group-property-flag': true,
              $active_feature_flags: ['basic-flag', 'group-property-flag'],
            }),
          })
        )
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      })

      it('should work with onlyEvaluateLocally=true', async () => {
        // Setup with no local flags to test the fallback behavior
        mockedFetch.mockImplementation(
          apiImplementation({
            decideFlags: { 'remote-flag': true },
            localFlags: { flags: [] }, // No local flags
          })
        )

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        mockedFetch.mockClear()

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
          },
          properties: {
            foo: 'bar',
          },
        })

        await posthog.flush()

        // Should not make any remote calls for flags
        expect(mockedFetch).not.toHaveBeenCalledWith(
          'http://example.com/flags/?v=4',
          expect.objectContaining({ method: 'POST' })
        )

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              foo: 'bar',
              // No feature flags should be added since onlyEvaluateLocally=true and no local flags
            }),
          })
        )
      })

      it('should work with onlyEvaluateLocally=false (default behavior)', async () => {
        // Setup with no local flags to test remote fallback
        mockedFetch.mockImplementation(
          apiImplementation({
            decideFlags: { 'remote-flag': true },
            localFlags: { flags: [] }, // No local flags
          })
        )

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        mockedFetch.mockClear()

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: false,
          },
          properties: {
            foo: 'bar',
          },
        })

        await posthog.flush()

        // Should make remote calls for flags
        expect(mockedFetch).toHaveBeenCalledWith(
          'http://example.com/flags/?v=4',
          expect.objectContaining({ method: 'POST' })
        )

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              foo: 'bar',
              '$feature/remote-flag': true,
            }),
          })
        )
      })

      it('should maintain backward compatibility with boolean sendFeatureFlags', async () => {
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: true, // Boolean value should still work
          properties: {
            foo: 'bar',
          },
        })

        await posthog.flush()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              foo: 'bar',
              '$feature/basic-flag': true,
              $active_feature_flags: ['basic-flag'],
            }),
          })
        )
      })

      it('should work with captureImmediate', async () => {
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        await posthog.captureImmediate({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            personProperties: {
              plan: 'premium',
            },
          },
          properties: {
            foo: 'bar',
          },
        })

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              foo: 'bar',
              '$feature/basic-flag': true,
              '$feature/person-property-flag': true, // Should be true due to explicit personProperties
              $active_feature_flags: ['basic-flag', 'person-property-flag'],
            }),
          })
        )
      })

      it('should only evaluate specified flags when flagKeys is provided', async () => {
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          flushAt: 1,
          fetchRetryCount: 0,
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          disableCompression: true,
        })

        await posthog.reloadFeatureFlags()

        posthog.capture({
          distinctId: 'user123',
          event: 'test event',
          sendFeatureFlags: {
            onlyEvaluateLocally: true,
            flagKeys: ['basic-flag'], // Only evaluate basic-flag, not person-property-flag
            personProperties: {
              plan: 'premium', // This would make person-property-flag true, but it shouldn't be evaluated
            },
          },
          properties: {
            foo: 'bar',
          },
        })

        await posthog.flush()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents?.[0]).toEqual(
          expect.objectContaining({
            distinct_id: 'user123',
            event: 'test event',
            properties: expect.objectContaining({
              foo: 'bar',
              '$feature/basic-flag': true, // Should be included
              $active_feature_flags: ['basic-flag'], // Only basic-flag should be active
              // person-property-flag should NOT be included even though personProperties would match
            }),
          })
        )

        // Verify person-property-flag is not in the properties
        expect(batchEvents?.[0].properties).not.toHaveProperty('$feature/person-property-flag')
      })
    })

    it('manages memory well when sending feature flags', async () => {
      const flags = {
        flags: [
          {
            id: 1,
            name: 'Beta Feature',
            key: 'beta-feature',
            active: true,
            filters: {
              groups: [
                {
                  properties: [],
                  rollout_percentage: 100,
                },
              ],
            },
          },
        ],
      }

      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: flags, decideFlags: { 'beta-feature': 'flags-fallback-value' } })
      )

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        maxCacheSize: 10,
        fetchRetryCount: 0,
        flushAt: 1,
        disableCompression: true,
      })

      expect(Object.keys(posthog.distinctIdHasSentFlagCalls).length).toEqual(0)

      for (let i = 0; i < 100; i++) {
        const distinctId = `some-distinct-id${i}`
        await posthog.getFeatureFlag('beta-feature', distinctId)

        await waitForPromises()
        vi.runOnlyPendingTimers()

        const batchEvents = getLastBatchEvents()
        expect(batchEvents).toMatchObject([
          {
            distinct_id: distinctId,
            event: '$feature_flag_called',
            properties: expect.objectContaining({
              $feature_flag: 'beta-feature',
              $feature_flag_response: true,
              $lib: 'posthog-node',
              $lib_version: '1.2.3',
              locally_evaluated: true,
              '$feature/beta-feature': true,
            }),
          },
        ])
        mockedFetch.mockClear()

        expect(Object.keys(posthog.distinctIdHasSentFlagCalls).length <= 10).toEqual(true)
      }
    })

    it('evicts only the least recently used distinct ids when the dedupe cache is full', () => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        maxCacheSize: 3,
        fetchRetryCount: 0,
        flushAt: 1,
        disableCompression: true,
      })

      const captureFlagCalled = (distinctId: string): void =>
        (posthog as any)._captureFlagCalledEventIfNeeded({
          distinctId,
          key: 'beta-feature',
          response: true,
          properties: {},
        })

      captureFlagCalled('user-1')
      captureFlagCalled('user-2')
      captureFlagCalled('user-3')

      // Touching user-1 again makes user-2 the least recently used entry.
      captureFlagCalled('user-1')
      captureFlagCalled('user-4')

      expect(Object.keys(posthog.distinctIdHasSentFlagCalls).sort()).toEqual(['user-1', 'user-3', 'user-4'])
    })

    it('keeps deduping retained distinct ids after an eviction', () => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        maxCacheSize: 2,
        fetchRetryCount: 0,
        flushAt: 1,
        disableCompression: true,
      })

      const captureSpy = vi.spyOn(posthog, 'capture').mockImplementation(() => {})
      const captureFlagCalled = (distinctId: string): void =>
        (posthog as any)._captureFlagCalledEventIfNeeded({
          distinctId,
          key: 'beta-feature',
          response: true,
          properties: {},
        })

      captureFlagCalled('user-1')
      captureFlagCalled('user-2')
      captureFlagCalled('user-3') // evicts user-1
      captureFlagCalled('user-3')
      captureFlagCalled('user-2')

      // user-1, user-2, user-3 each reported once; the repeats of user-2/user-3 were deduped.
      expect(captureSpy).toHaveBeenCalledTimes(3)
    })

    it.each([-1, 0.5])('never evicts the current distinct id when maxCacheSize is %s', (maxCacheSize) => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        maxCacheSize,
        fetchRetryCount: 0,
        flushAt: 1,
        disableCompression: true,
      })

      const captureSpy = vi.spyOn(posthog, 'capture').mockImplementation(() => {})

      for (let i = 0; i < 3; i++) {
        ;(posthog as any)._captureFlagCalledEventIfNeeded({
          distinctId: 'user-1',
          key: 'beta-feature',
          response: true,
          properties: {},
        })
      }

      expect(captureSpy).toHaveBeenCalledTimes(1)
    })

    it('$feature_flag_called is called appropriately when querying flags', async () => {
      mockedFetch.mockClear()

      const flags = {
        flags: [
          {
            id: 1,
            name: 'Beta Feature',
            key: 'beta-feature',
            active: true,
            filters: {
              groups: [
                {
                  properties: [{ key: 'region', value: 'USA' }],
                  rollout_percentage: 100,
                },
              ],
            },
          },
        ],
      }

      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: flags, decideFlags: { 'flags-flag': 'flags-value' } })
      )

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        maxCacheSize: 10,
        fetchRetryCount: 0,
        disableCompression: true,
      })

      vi.runOnlyPendingTimers()

      expect(
        await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
          personProperties: { region: 'USA', name: 'Aloha' },
        })
      ).toEqual(true)

      // TRICKY: There's now an extra step before events are queued, so need to wait for that to resolve
      vi.runOnlyPendingTimers()
      await waitForPromises()
      await posthog.flush()

      expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.any(Object))

      expect(getLastBatchEvents()?.[0]).toEqual(
        expect.objectContaining({
          distinct_id: 'some-distinct-id',
          event: '$feature_flag_called',
          properties: expect.objectContaining({
            $feature_flag: 'beta-feature',
            $feature_flag_response: true,
            '$feature/beta-feature': true,
            $lib: 'posthog-node',
            $lib_version: '1.2.3',
            locally_evaluated: true,
            $geoip_disable: true,
          }),
        })
      )
      mockedFetch.mockClear()

      // # called again for same user, shouldn't call capture again
      expect(
        await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
          personProperties: { region: 'USA', name: 'Aloha' },
        })
      ).toEqual(true)
      vi.runOnlyPendingTimers()
      await waitForPromises()
      await posthog.flush()

      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.any(Object))

      // # called for different user, should call capture again
      expect(
        await posthog.getFeatureFlag('beta-feature', 'some-distinct-id2', {
          groups: { x: 'y' },
          personProperties: { region: 'USA', name: 'Aloha' },
          disableGeoip: false,
        })
      ).toEqual(true)
      vi.runOnlyPendingTimers()
      await waitForPromises()
      await posthog.flush()
      expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.any(Object))

      expect(getLastBatchEvents()?.[0]).toEqual(
        expect.objectContaining({
          distinct_id: 'some-distinct-id2',
          event: '$feature_flag_called',
        })
      )
      expect(getLastBatchEvents()?.[0].properties).toMatchObject({
        $feature_flag: 'beta-feature',
        $feature_flag_response: true,
        $lib: 'posthog-node',
        $lib_version: '1.2.3',
        locally_evaluated: true,
        '$feature/beta-feature': true,
        $groups: { x: 'y' },
      })
      mockedFetch.mockClear()

      // # called for different user, but send configuration is false, so should NOT call capture again
      expect(
        await posthog.getFeatureFlag('beta-feature', 'some-distinct-id23', {
          personProperties: { region: 'USA', name: 'Aloha' },
          sendFeatureFlagEvents: false,
        })
      ).toEqual(true)
      vi.runOnlyPendingTimers()
      await waitForPromises()
      await posthog.flush()
      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.any(Object))

      // # called for different flag, falls back to flags, should call capture again
      expect(
        await posthog.getFeatureFlag('flags-flag', 'some-distinct-id2345', {
          groups: { organization: 'org1' },
          personProperties: { region: 'USA', name: 'Aloha' },
        })
      ).toEqual('flags-value')
      vi.runOnlyPendingTimers()
      await waitForPromises()
      await posthog.flush()
      // one to flags, one to batch
      expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
      expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.any(Object))

      expect(getLastBatchEvents()?.[0]).toEqual(
        expect.objectContaining({
          distinct_id: 'some-distinct-id2345',
          event: '$feature_flag_called',
          properties: expect.objectContaining({
            $feature_flag: 'flags-flag',
            $feature_flag_response: 'flags-value',
            $lib: 'posthog-node',
            $lib_version: '1.2.3',
            locally_evaluated: false,
            '$feature/flags-flag': 'flags-value',
            $groups: { organization: 'org1' },
          }),
        })
      )
      mockedFetch.mockClear()

      expect(
        await posthog.isFeatureEnabled('flags-flag', 'some-distinct-id2345', {
          groups: { organization: 'org1' },
          personProperties: { region: 'USA', name: 'Aloha' },
        })
      ).toEqual(true)
      vi.runOnlyPendingTimers()
      await waitForPromises()
      await posthog.flush()
      // call flags, but not batch
      expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
      expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.any(Object))
    })

    describe('`sendFeatureFlagEvent` client option', () => {
      beforeEach(() => {
        mockedFetch.mockClear()
        const flags = {
          flags: [
            {
              id: 1,
              name: 'Beta Feature',
              key: 'beta-feature',
              active: true,
              filters: {
                groups: [
                  {
                    properties: [],
                    rollout_percentage: 100,
                  },
                ],
              },
            },
          ],
        }
        mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      })

      afterAll(() => {
        mockedFetch.mockClear()
      })

      const methods = [
        { name: 'getFeatureFlag', expectedValue: true },
        { name: 'isFeatureEnabled', expectedValue: true },
      ] as const

      describe.each(methods)('$name', ({ name: methodName, expectedValue }) => {
        it('respects client sendFeatureFlagEvent option when method-level option is not provided', async () => {
          posthog = new PostHog('TEST_API_KEY', {
            host: 'http://example.com',
            personalApiKey: 'TEST_PERSONAL_API_KEY',
            sendFeatureFlagEvent: false, // We expect this to be respected
          })

          vi.runOnlyPendingTimers()

          // Call method WITHOUT specifying sendFeatureFlagEvents option
          // This should respect the global sendFeatureFlagEvent: false setting
          const result = await posthog[methodName]('beta-feature', 'some-distinct-id')
          expect(result).toEqual(expectedValue)

          await waitForPromises()
          await posthog.flush()

          // Should NOT send $feature_flag_called event because global setting is false
          expect(mockedFetch).not.toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
        })

        it('overrides client sendFeatureFlagEvent option when method-level option is provided', async () => {
          posthog = new PostHog('TEST_API_KEY', {
            host: 'http://example.com',
            personalApiKey: 'TEST_PERSONAL_API_KEY',
            sendFeatureFlagEvent: false,
          })

          vi.runOnlyPendingTimers()

          // Call method WITH sendFeatureFlagEvents: true to override global setting
          const result = await posthog[methodName]('beta-feature', 'some-distinct-id', { sendFeatureFlagEvents: true })
          expect(result).toEqual(expectedValue)

          vi.runOnlyPendingTimers()
          await waitForPromises()
          await posthog.flush()

          // The client option should have been overridden, allowing the event to be sent
          expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.anything())
        })
      })
    })

    it('should do getFeatureFlagPayloads', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      await expect(
        posthog.getFeatureFlagPayload('feature-variant', '123', 'variant', { groups: { org: '123' } })
      ).resolves.toEqual(2)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":true') })
      )
    })

    it('should not double parse json with getFeatureFlagPayloads and local eval', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        flushAt: 1,
        fetchRetryCount: 0,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        disableCompression: true,
      })

      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      mockedFetch.mockClear()

      await expect(
        posthog.getFeatureFlagPayload('feature-array', '123', true, { onlyEvaluateLocally: true })
      ).resolves.toEqual([1])
      expect(mockedFetch).toHaveBeenCalledTimes(0)

      await expect(posthog.getFeatureFlagPayload('feature-array', '123')).resolves.toEqual([1])
      expect(mockedFetch).toHaveBeenCalledTimes(0)

      await expect(posthog.getFeatureFlagPayload('false-flag', '123', true)).resolves.toEqual(300)
      // Check no non-batch API calls were made
      const additionalNonBatchCalls = mockedFetch.mock.calls.filter((call) => !(call[0] as string).includes('/batch'))
      expect(additionalNonBatchCalls.length).toBe(0)
    })

    it('should not double parse json with getFeatureFlagPayloads and server eval', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      await expect(
        posthog.getFeatureFlagPayload('feature-array', '123', undefined, { groups: { org: '123' } })
      ).resolves.toEqual([1])
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":true') })
      )
    })

    it('should do getFeatureFlagPayloads without matchValue', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      await expect(
        posthog.getFeatureFlagPayload('feature-variant', '123', undefined, { groups: { org: '123' } })
      ).resolves.toEqual(2)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
    })

    it('should do getFeatureFlags with geoip disabled and enabled', async () => {
      expect(mockedFetch).toHaveBeenCalledTimes(0)
      await expect(
        posthog.getFeatureFlagPayload('feature-variant', '123', 'variant', { groups: { org: '123' } })
      ).resolves.toEqual(2)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":true') })
      )

      mockedFetch.mockClear()

      await expect(posthog.isFeatureEnabled('feature-variant', '123', { disableGeoip: false })).resolves.toEqual(true)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({ method: 'POST', body: expect.stringContaining('"geoip_disable":false') })
      )
    })

    it('should forward person properties and add default group properties for feature flags', async () => {
      await posthog.getFeatureFlag('random_key', 'some_id', {
        groups: { company: 'id:5', instance: 'app.posthog.com' },
        personProperties: { x1: 'y1' },
        groupProperties: { company: { x: 'y' } },
      })
      vi.runOnlyPendingTimers()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          body: JSON.stringify({
            token: 'TEST_API_KEY',
            distinct_id: 'some_id',
            groups: { company: 'id:5', instance: 'app.posthog.com' },
            person_properties: {
              x1: 'y1',
            },
            group_properties: {
              company: { $group_key: 'id:5', x: 'y' },
              instance: { $group_key: 'app.posthog.com' },
            },
            geoip_disable: true,
            flag_keys_to_evaluate: ['random_key'],
            evaluation_runtime: 'server',
          }),
        })
      )

      mockedFetch.mockClear()

      await posthog.getFeatureFlag('random_key', 'some_id', {
        groups: { company: 'id:5', instance: 'app.posthog.com' },
        personProperties: { distinct_id: 'override' },
        groupProperties: { company: { $group_key: 'group_override' } },
      })
      vi.runOnlyPendingTimers()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          body: JSON.stringify({
            token: 'TEST_API_KEY',
            distinct_id: 'some_id',
            groups: { company: 'id:5', instance: 'app.posthog.com' },
            person_properties: {
              distinct_id: 'override',
            },
            group_properties: {
              company: { $group_key: 'group_override' },
              instance: { $group_key: 'app.posthog.com' },
            },
            geoip_disable: true,
            flag_keys_to_evaluate: ['random_key'],
            evaluation_runtime: 'server',
          }),
        })
      )

      mockedFetch.mockClear()

      // test nones
      await posthog.getAllFlagsAndPayloads('some_id', {
        groups: undefined,
        personProperties: undefined,
        groupProperties: undefined,
      })

      vi.runOnlyPendingTimers()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          body: JSON.stringify({
            token: 'TEST_API_KEY',
            distinct_id: 'some_id',
            groups: {},
            person_properties: {},
            group_properties: {},
            geoip_disable: true,
            evaluation_runtime: 'server',
          }),
        })
      )

      mockedFetch.mockClear()
      await posthog.getAllFlags('some_id', {
        groups: { company: 'id:5' },
        personProperties: undefined,
        groupProperties: undefined,
      })
      vi.runOnlyPendingTimers()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          body: JSON.stringify({
            token: 'TEST_API_KEY',
            distinct_id: 'some_id',
            groups: { company: 'id:5' },
            person_properties: {},
            group_properties: { company: { $group_key: 'id:5' } },
            geoip_disable: true,
            evaluation_runtime: 'server',
          }),
        })
      )

      mockedFetch.mockClear()
      await posthog.getFeatureFlagPayload('random_key', 'some_id', undefined)
      vi.runOnlyPendingTimers()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          body: JSON.stringify({
            token: 'TEST_API_KEY',
            distinct_id: 'some_id',
            groups: {},
            person_properties: {},
            group_properties: {},
            geoip_disable: true,
            flag_keys_to_evaluate: ['random_key'],
            evaluation_runtime: 'server',
          }),
        })
      )

      mockedFetch.mockClear()

      await posthog.isFeatureEnabled('random_key', 'some_id')
      vi.runOnlyPendingTimers()

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          body: JSON.stringify({
            token: 'TEST_API_KEY',
            distinct_id: 'some_id',
            groups: {},
            person_properties: {},
            group_properties: {},
            geoip_disable: true,
            flag_keys_to_evaluate: ['random_key'],
            evaluation_runtime: 'server',
          }),
        })
      )
    })

    it('should log error when flags response has errors', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: { 'feature-1': true },
          flagsPayloads: {},
          errorsWhileComputingFlags: true,
        })
      )

      await posthog.getFeatureFlag('feature-1', '123')

      expect(errorSpy).toHaveBeenCalledWith(
        '[FEATURE FLAGS] Error while computing feature flags, some flags may be missing or incorrect. Learn more at https://posthog.com/docs/feature-flags/best-practices'
      )

      errorSpy.mockRestore()
    })
  })

  describe('evaluation runtime', () => {
    beforeEach(() => {
      mockedFetch.mockClear()
    })

    it('should declare the server runtime on /flags requests', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: { 'test-flag': true },
          flagsPayloads: {},
        })
      )

      const posthogServer = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })

      await posthogServer.getAllFlags('some-distinct-id')

      // Without this the server infers the runtime from request headers. An unrecognized
      // User-Agent falls through to browser signals like `sec-fetch-mode`, which Node's fetch
      // always sends, so the request resolves to the client runtime and loses `server` flags.
      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"evaluation_runtime":"server"'),
        })
      )

      await posthogServer.shutdown()
    })
  })

  describe('evaluation contexts', () => {
    beforeEach(() => {
      mockedFetch.mockClear()
    })

    it('should send evaluation contexts when configured', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: { 'test-flag': true },
          flagsPayloads: {},
        })
      )

      const posthogWithEnvs = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        evaluationContexts: ['production', 'backend'],
        ...posthogImmediateResolveOptions,
      })

      await posthogWithEnvs.getAllFlags('some-distinct-id')

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"evaluation_contexts":["production","backend"]'),
        })
      )

      await posthogWithEnvs.shutdown()
    })

    it('should not send evaluation contexts when not configured', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: { 'test-flag': true },
          flagsPayloads: {},
        })
      )

      const posthogWithoutEnvs = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })

      await posthogWithoutEnvs.getAllFlags('some-distinct-id')

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          method: 'POST',
          body: expect.not.stringContaining('evaluation_contexts'),
        })
      )

      await posthogWithoutEnvs.shutdown()
    })

    it('should not send evaluation contexts when configured as empty array', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: { 'test-flag': true },
          flagsPayloads: {},
        })
      )

      const posthogWithEmptyEnvs = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        evaluationContexts: [],
        ...posthogImmediateResolveOptions,
      })

      await posthogWithEmptyEnvs.getAllFlags('some-distinct-id')

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          method: 'POST',
          body: expect.not.stringContaining('evaluation_contexts'),
        })
      )

      await posthogWithEmptyEnvs.shutdown()
    })

    it('should support deprecated evaluationEnvironments field', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: { 'test-flag': true },
          flagsPayloads: {},
        })
      )

      const posthogWithDeprecated = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        evaluationEnvironments: ['production', 'backend'],
        ...posthogImmediateResolveOptions,
      })

      await posthogWithDeprecated.getAllFlags('some-distinct-id')

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/flags/?v=4',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"evaluation_contexts":["production","backend"]'),
        })
      )

      await posthogWithDeprecated.shutdown()
    })
  })

  describe('getRemoteConfigPayload', () => {
    let requestRemoteConfigPayloadSpy: vi.SpyInstance

    const remoteConfigResponse = (status: number, body: string): any => ({
      status,
      text: () => Promise.resolve(body),
      json: () => Promise.resolve(JSON.parse(body)),
      body: { cancel: vi.fn(() => Promise.resolve()) },
    })

    // Local evaluation off, so the definitions poller makes no fetch calls and emits no errors
    const createRemoteConfigClient = (): PostHog => {
      const client = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        enableLocalEvaluation: false,
      })
      mockedFetch.mockClear()
      return client
    }

    beforeEach(() => {
      // Reset the mock for each test
      mockedFetch.mockClear()

      // Initialize posthog with personalApiKey
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
      })

      // Mock the private method using vi.spyOn (now on the client, not the poller)
      requestRemoteConfigPayloadSpy = vi.spyOn(posthog as any, '_requestRemoteConfigPayload')
    })

    it('should throw error when personalApiKey is not provided', async () => {
      const posthogWithoutKey = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
      })

      await expect(posthogWithoutKey.getRemoteConfigPayload('test-flag')).rejects.toThrow(
        'Personal API key is required for remote config payload decryption'
      )
    })

    it('should return undefined without fetching when api key is missing', async () => {
      const posthogWithoutProjectKey = new PostHog('  \n\t ', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
      })
      mockedFetch.mockClear()

      await expect(posthogWithoutProjectKey.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('should return empty object when no payload is available', async () => {
      requestRemoteConfigPayloadSpy.mockResolvedValue({
        status: 200,
        text: () => Promise.resolve(JSON.stringify({})),
      })

      const payload = await posthog.getRemoteConfigPayload('test-flag')
      expect(payload).toEqual({})
      expect(requestRemoteConfigPayloadSpy).toHaveBeenCalledWith('test-flag')
    })

    it('should handle double-encoded JSON payload', async () => {
      const doubleEncodedPayload = '{ "foo":["bar","baz"]}'
      requestRemoteConfigPayloadSpy.mockResolvedValue({
        status: 200,
        text: () => Promise.resolve(JSON.stringify(doubleEncodedPayload)),
      })

      const payload = await posthog.getRemoteConfigPayload('test-flag')
      expect(payload).toEqual({
        foo: ['bar', 'baz'],
      })
      expect(requestRemoteConfigPayloadSpy).toHaveBeenCalledWith('test-flag')
    })

    it('should handle simple JSON payload', async () => {
      const simplePayload = { foo: ['bar', 'baz'] }
      requestRemoteConfigPayloadSpy.mockResolvedValue({
        status: 200,
        text: () => Promise.resolve(JSON.stringify(simplePayload)),
      })

      const payload = await posthog.getRemoteConfigPayload('test-flag')
      expect(payload).toEqual(simplePayload)
      expect(requestRemoteConfigPayloadSpy).toHaveBeenCalledWith('test-flag')
    })

    it('should work without local evaluation enabled', async () => {
      // Create a client with personalApiKey but local evaluation disabled
      const posthogWithoutLocalEval = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        fetchRetryCount: 0,
        disableCompression: true,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        enableLocalEvaluation: false,
      })

      // Spy on the method for this instance
      const spy = vi.spyOn(posthogWithoutLocalEval as any, '_requestRemoteConfigPayload')
      spy.mockResolvedValue({
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ test: 'payload' })),
      })

      const payload = await posthogWithoutLocalEval.getRemoteConfigPayload('test-flag')
      expect(payload).toEqual({ test: 'payload' })
      expect(spy).toHaveBeenCalledWith('test-flag')

      // Verify that no poller was created
      expect(posthogWithoutLocalEval['featureFlagsPoller']).toBeUndefined()
    })

    it('should include project API key in the remote config URL', async () => {
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, JSON.stringify({ test: 'payload' })))

      await posthog.getRemoteConfigPayload('test-flag')

      expect(mockedFetch).toHaveBeenCalledWith(
        'http://example.com/api/projects/@current/feature_flags/test-flag/remote_config?token=TEST_API_KEY',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            Authorization: 'Bearer TEST_PERSONAL_API_KEY',
          }),
        })
      )
    })

    it.each([
      ['a/b?c#d e', 'a%2Fb%3Fc%23d%20e'],
      ['50%', '50%25'],
      ['a%2Fb', 'a%252Fb'],
      ['café', 'caf%C3%A9'],
      ['../../../users/@me/#', '..%2F..%2F..%2Fusers%2F%40me%2F%23'],
    ])('should send the flag key %s as one path segment', async (flagKey, segment) => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, JSON.stringify({ a: 1 })))

      await expect(client.getRemoteConfigPayload(flagKey)).resolves.toEqual({ a: 1 })

      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch.mock.calls[0][0]).toBe(
        `http://example.com/api/projects/@current/feature_flags/${segment}/remote_config?token=TEST_API_KEY`
      )
    })

    it('should keep the path of a host with a path in front of the encoded flag key', async () => {
      const client = new PostHog('TEST_API_KEY', {
        host: 'http://example.com/posthog',
        fetchRetryCount: 0,
        disableCompression: true,
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        enableLocalEvaluation: false,
      })
      mockedFetch.mockClear()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, JSON.stringify({ a: 1 })))

      await expect(client.getRemoteConfigPayload('../../../users/@me/#')).resolves.toEqual({ a: 1 })

      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch.mock.calls[0][0]).toBe(
        'http://example.com/posthog/api/projects/@current/feature_flags/..%2F..%2F..%2Fusers%2F%40me%2F%23/remote_config?token=TEST_API_KEY'
      )
    })

    it.each<unknown>(['', '.', '..', '\uD800', [''], ['.'], ['..'], new String('..'), { toString: () => '..' }])(
      'should send no request, emit an error and resolve undefined for the flag key %p',
      async (flagKey) => {
        const client = createRemoteConfigClient()
        mockedFetch.mockResolvedValue(remoteConfigResponse(200, JSON.stringify({ a: 1 })))
        const errors: unknown[] = []
        client.on('error', (error) => errors.push(error))

        await expect(client.getRemoteConfigPayload(flagKey as string)).resolves.toBeUndefined()

        expect(mockedFetch).not.toHaveBeenCalled()
        expect(errors).toEqual([expect.any(Error)])
        await expect(client.getRemoteConfigPayload('test-flag')).resolves.toEqual({ a: 1 })
        expect(mockedFetch).toHaveBeenCalledTimes(1)
      }
    )

    it.each([
      [401, '{"detail":"Authentication failed"}'],
      [404, '{"detail":"Not found."}'],
      [429, '{"detail":"Request was throttled."}'],
      [500, '{"detail":"Server error"}'],
    ])('should emit an error with the status code and resolve undefined for a %s response', async (status, body) => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(status, body))
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()

      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeInstanceOf(RemoteConfigPayloadError)
      expect(errors[0]).toMatchObject({ statusCode: status, flagKey: 'test-flag' })
    })

    it('should resolve undefined without an error for an empty 200 body', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, ''))
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toHaveLength(0)
    })

    it('should resolve null for a disabled flag', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, 'null'))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeNull()
    })

    it('should decode a JSON-encoded string payload from the response', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, JSON.stringify('{"max_items":25}')))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toEqual({ max_items: 25 })
    })

    it('should resolve undefined and emit the error when the request fails', async () => {
      const networkError = new Error('connect ECONNREFUSED')
      const client = createRemoteConfigClient()
      mockedFetch.mockRejectedValue(networkError)
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toEqual([networkError])
    })
    it('should cancel the unread body of a failure response', async () => {
      const client = createRemoteConfigClient()
      const response = remoteConfigResponse(404, '{"detail":"Not found."}')
      mockedFetch.mockResolvedValue(response)
      client.on('error', () => {})

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(response.body.cancel).toHaveBeenCalledTimes(1)
    })

    it('should resolve undefined for a failure response when nothing listens for errors', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(500, '{"detail":"Server error"}'))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
    })

    it('should log a failure response once in debug mode', async () => {
      const client = createRemoteConfigClient()
      const logger = (client as any)._logger
      const logSpies = ['info', 'warn', 'error'].map((level) => vi.spyOn(logger, level).mockImplementation(() => {}))
      client.debug(true)
      mockedFetch.mockResolvedValue(remoteConfigResponse(404, '{"detail":"Not found."}'))

      await client.getRemoteConfigPayload('test-flag')

      const calls = logSpies.flatMap((spy) => spy.mock.calls)
      expect(calls).toHaveLength(1)
      expect(JSON.stringify(calls)).toContain('test-flag')
    })

    it('should return the payload of a later call after a failure response', async () => {
      const client = createRemoteConfigClient()
      client.on('error', () => {})
      mockedFetch
        .mockResolvedValueOnce(remoteConfigResponse(401, '{"detail":"Authentication failed"}'))
        .mockResolvedValueOnce(remoteConfigResponse(200, JSON.stringify({ a: 1 })))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toEqual({ a: 1 })
    })

    it('should resolve undefined without an error for a 204 response', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(204, ''))
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toHaveLength(0)
    })

    it('should treat a 304 response as a failure', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(304, ''))
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toEqual([expect.objectContaining({ statusCode: 304 })])
    })

    it('should resolve undefined without an error for a whitespace-only 200 body', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, ' \n'))
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toHaveLength(0)
    })

    it('should resolve undefined and emit the error when the body cannot be read', async () => {
      const client = createRemoteConfigClient()
      const readError = new Error('premature close')
      mockedFetch.mockResolvedValue({ status: 200, text: () => Promise.reject(readError) } as any)
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toEqual([readError])
    })

    it('should resolve undefined and emit the error for a 200 body that is not JSON', async () => {
      const client = createRemoteConfigClient()
      mockedFetch.mockResolvedValue(remoteConfigResponse(200, '<html>'))
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))

      await expect(client.getRemoteConfigPayload('test-flag')).resolves.toBeUndefined()
      expect(errors).toEqual([expect.any(SyntaxError)])
    })
  })
})
