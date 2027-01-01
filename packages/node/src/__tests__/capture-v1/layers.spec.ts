import { type JsonType, PostHogPersistedProperty } from '@posthog/core'

import { _resetDeprecationWarningsForTests } from '@/client'
import { CaptureExceptionOptions, EventMessage, PostHog, PostHogOptions } from '@/entrypoints/index.node'
import { FeatureFlagEvaluations } from '@/feature-flag-evaluations'
import { version } from '@/version'
import { AI_CAPTURE_PATH, ANALYTICS_CAPTURE_PATH, apiImplementationV4, captureEvents } from '../utils'
import { V1WiringHarness } from '../utils/v1-wiring'

const { TRACE_ID, SPAN_ID } = vi.hoisted(() => ({
  TRACE_ID: '0af7651916cd43dd8448eb211c80319c',
  SPAN_ID: 'b7ad6b7169203331',
}))

vi.mock('@/extensions/error-tracking/trace-context', () => ({
  getActiveTraceProperties: async () => ({ $trace_id: TRACE_ID, $span_id: SPAN_ID }),
}))

type Layers = {
  event?: Record<string, JsonType>
  context?: Record<string, JsonType>
  global?: Record<string, JsonType>
}

type Source = keyof Layers

const SOURCES: Source[] = ['event', 'context', 'global']

const SDK_PAIR = { $lib: 'posthog-node', $lib_version: version }

/** The `$lib` and `$lib_version` keys that are present, so a missing key fails `toStrictEqual`. */
const libPair = (properties: Record<string, any>): Record<string, any> =>
  Object.fromEntries(['$lib', '$lib_version'].filter((key) => key in properties).map((key) => [key, properties[key]]))

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** What `beforeSend` received, copied so later changes cannot alter it. */
type HookView = { event: string; properties: Record<string, any>; options?: Record<string, JsonType> }

/** A `flags` snapshot with one enabled flag `x` set to variant `v`, built without a network call. */
const flagSnapshot = (): FeatureFlagEvaluations =>
  new FeatureFlagEvaluations({
    host: { captureFlagCalledEventIfNeeded: () => {}, logWarning: () => {} },
    distinctId: 'u',
    flags: {
      x: {
        key: 'x',
        enabled: true,
        variant: 'v',
        payload: undefined,
        id: 1,
        version: 1,
        reason: undefined,
        locallyEvaluated: true,
        hasExperiment: undefined,
      },
    },
  })

describe('layered event values', () => {
  vi.useFakeTimers()

  const harness = new V1WiringHarness()
  const wireEvents = (path: string = ANALYTICS_CAPTURE_PATH): any[] => captureEvents(harness.fetch, path)

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    harness.useDefaultRouting()
  })

  afterEach(async () => {
    await harness.cleanup()
    vi.clearAllMocks()
  })

  /** Sends what `send` captures on a new client and returns the one wire event it produced. */
  const sendOne = async (
    send: (client: PostHog) => unknown,
    clientOptions?: PostHogOptions,
    path: string = ANALYTICS_CAPTURE_PATH
  ): Promise<any> => {
    const client = harness.makeClient(clientOptions)
    await send(client)
    await client.flush()
    const events = wireEvents(path)
    expect(events).toHaveLength(1)
    return events[0]
  }

  /** Captures one event with options from the event, a context and `registerOptions()`. */
  const captureWithOptionLayers = (layers: Layers, message: Partial<EventMessage> = {}) =>
    sendOne(async (client) => {
      if (layers.global) {
        await client.registerOptions(layers.global)
      }
      const capture = (): void =>
        client.capture({ distinctId: 'u', event: 'e', ...message, options: layers.event ?? message.options })
      return layers.context ? client.withContext({ options: layers.context }, capture) : capture()
    })

  /**
   * Sends one event whose properties come from the event, a context and `register()`, and returns
   * the wire event plus what `beforeSend` saw.
   */
  const sendWithPropertyLayers = async (
    layers: Layers,
    message: Partial<EventMessage> = {},
    clientOptions: PostHogOptions = {}
  ): Promise<{ event: any; hookSaw: HookView }> => {
    const seen: HookView[] = []
    const event = await sendOne(
      async (client) => {
        if (layers.global) {
          await client.register(layers.global)
        }
        const capture = (): void =>
          client.capture({ distinctId: 'u', event: 'e', ...message, properties: layers.event ?? message.properties })
        return layers.context ? client.withContext({ properties: layers.context }, capture) : capture()
      },
      {
        ...clientOptions,
        beforeSend: (hookEvent) => {
          seen.push(
            structuredClone({
              event: hookEvent!.event,
              properties: hookEvent!.properties!,
              options: hookEvent!.options,
            })
          )
          return hookEvent
        },
      }
    )
    expect(seen).toHaveLength(1)
    return { event, hookSaw: seen[0] }
  }

  describe('superProperties option', () => {
    const optOutClient = (): PostHog =>
      harness.makeClient({ defaultOptIn: false, superProperties: { environment: 'production', region: 'us' } })

    it('is on the first wire event, copied from the caller, and the event wins over it', async () => {
      const superProperties = { environment: 'production', region: 'us' }
      const event = await sendOne(
        (client) => {
          superProperties.environment = 'changed after init'
          client.capture({ distinctId: 'u', event: 'e', properties: { region: 'eu' } })
        },
        { superProperties }
      )

      expect(event.properties).toMatchObject({ environment: 'production', region: 'eu' })
    })

    it('is kept while opted out and sent after optIn()', async () => {
      const client = optOutClient()
      client.capture({ distinctId: 'u', event: 'while_opted_out' })
      await client.flush()
      expect(wireEvents()).toHaveLength(0)

      await client.optIn()
      client.capture({ distinctId: 'u', event: 'after_opt_in' })
      await client.flush()

      expect(wireEvents()).toHaveLength(1)
      expect(wireEvents()[0]).toMatchObject({ event: 'after_opt_in', properties: { environment: 'production' } })
    })

    it.each<[string, unknown]>([
      ['a string', 'prod'],
      ['an array', ['a']],
      ['a number', 1],
    ])('logs an error and ignores %s', async (_label, superProperties) => {
      const event = await sendOne((client) => client.capture({ distinctId: 'u', event: 'e' }), {
        superProperties: superProperties as any,
      })

      expect(event.properties).not.toHaveProperty('0')
      expect(console.error).toHaveBeenCalledWith('[PostHog] superProperties takes an object; ignoring the value')
    })

    it.each<[string, PostHogOptions]>([
      ['is empty', { superProperties: {} }],
      ['is null', { superProperties: null as any }],
      ['is set on a disabled client', { disabled: true, superProperties: { environment: 'production' } }],
    ])('stores nothing when it %s', (_label, options) => {
      const client = harness.makeClient(options)

      expect(client.getPersistedProperty(PostHogPersistedProperty.Props)).toBeUndefined()
      expect(console.error).not.toHaveBeenCalled()
    })
  })

  describe('superOptions option', () => {
    const send = (options: PostHogOptions, run?: (client: PostHog) => unknown): Promise<any> =>
      sendOne(async (client) => {
        await run?.(client)
        client.capture({ distinctId: 'u', event: 'e' })
      }, options)

    it('is on the first wire event, copied from the caller', async () => {
      const superOptions = { process_person_profile: false }
      const event = await sendOne(
        (client) => {
          superOptions.process_person_profile = true
          client.capture({ distinctId: 'u', event: 'e' })
        },
        { superOptions }
      )

      expect(event.options).toEqual({ process_person_profile: false })
    })

    it('loses to the event and context options', async () => {
      const event = await sendOne(
        (client) =>
          client.withContext({ options: { cookieless_mode: false } }, () =>
            client.capture({ distinctId: 'u', event: 'e', options: { process_person_profile: true } })
          ),
        { superOptions: { cookieless_mode: true, process_person_profile: false, product_tour_id: 't' } }
      )

      expect(event.options).toEqual({ cookieless_mode: false, process_person_profile: true, product_tour_id: 't' })
    })

    it('shares the registerOptions() store', async () => {
      const superOptions = { cookieless_mode: true, product_tour_id: 'a', disable_skew_correction: true }
      const event = await send({ superOptions }, async (client) => {
        await client.registerOptions({ product_tour_id: 'b' })
        await client.unregisterOptions('cookieless_mode')
      })

      expect(event.options).toEqual({ product_tour_id: 'b', disable_skew_correction: true })
    })

    it.each<[string, unknown]>([
      ['a string', 'prod'],
      ['an array', ['a']],
      ['a number', 1],
    ])('logs an error and ignores %s', async (_label, superOptions) => {
      const event = await send({ superOptions: superOptions as any })

      expect(event.options ?? {}).not.toHaveProperty('0')
      expect(console.error).toHaveBeenCalledWith('[PostHog] superOptions takes an object; ignoring the value')
    })

    it.each<[string, PostHogOptions]>([
      ['disabled: true', { disabled: true }],
      ['a blank project token', {}],
    ])('stores nothing on a client with %s', async (label, options) => {
      const client = new PostHog(label === 'a blank project token' ? '  ' : 'phc_test', {
        ...options,
        superProperties: { environment: 'production' },
        superOptions: { cookieless_mode: true },
      })

      const message = await client.prepareEventMessage({ distinctId: 'u', event: 'e' })

      expect(client.getPersistedProperty(PostHogPersistedProperty.Props)).toBeUndefined()
      expect(message.options ?? {}).not.toHaveProperty('cookieless_mode')
      await client.shutdown()
    })
  })

  describe('properties', () => {
    it.each<[string, Layers, JsonType]>([
      [
        'the event beats context and global',
        { event: { k: 'event' }, context: { k: 'context' }, global: { k: 'global' } },
        'event',
      ],
      ['context beats global', { context: { k: 'context' }, global: { k: 'global' } }, 'context'],
      ['global fills alone', { global: { k: 'global' } }, 'global'],
      [
        'undefined on the event counts as unset',
        { event: { k: undefined as any }, context: { k: 'context' } },
        'context',
      ],
      ['null on the event blocks the fill', { event: { k: null }, context: { k: 'context' } }, null],
      ['null in context blocks the global fill', { context: { k: null }, global: { k: 'global' } }, null],
    ])('%s', async (_label, layers, expected) => {
      const { event, hookSaw } = await sendWithPropertyLayers(layers)

      expect(event.properties.k).toStrictEqual(expected)
      expect(hookSaw.properties.k).toStrictEqual(expected)
    })

    describe('nested fill', () => {
      it.each(['$set', '$set_once', '$groups', '$group_set'])('%s fills inner keys one level deep', async (key) => {
        const { event } = await sendWithPropertyLayers({
          event: { [key]: { a: 'event', u: undefined as any } },
          context: { [key]: { a: 'context', b: 'context', u: 'context' } },
          global: { [key]: { b: 'global', c: 'global' } },
        })

        expect(event.properties[key]).toStrictEqual({ a: 'event', b: 'context', c: 'global', u: 'context' })
      })

      it.each<[string, Layers, JsonType]>([
        ['an event $set that is not an object wins whole', { event: { $set: 'x' }, context: { $set: { a: 1 } } }, 'x'],
        ['$unset uses the top-level rule', { event: { $unset: ['a'] }, context: { $unset: ['b'] } }, ['a']],
        [
          'any other object uses the top-level rule',
          { event: { meta: { a: 1 } }, context: { meta: { b: 2 } } },
          { a: 1 },
        ],
      ])('%s', async (_label, layers, expected) => {
        const key = Object.keys(layers.event!)[0]
        const { event } = await sendWithPropertyLayers(layers)

        expect(event.properties[key]).toStrictEqual(expected)
      })

      it('an event value with its own toJSON is never merged, so its encoding is honored', async () => {
        class Redacting {
          constructor(
            readonly a: string,
            readonly secret: string
          ) {}
          toJSON(): Record<string, string> {
            return { a: this.a }
          }
        }
        const { event } = await sendWithPropertyLayers({
          event: { $set: new Redacting('event', 'hidden') as any },
          context: { $set: { b: 'context' } },
        })

        expect(event.properties.$set).toStrictEqual({ a: 'event' })
      })

      it('a filled default never changes the registered object', async () => {
        const registered = { a: 'global' }
        await sendWithPropertyLayers({ event: { $set: { b: 'event' } }, global: { $set: registered } })

        expect(registered).toStrictEqual({ a: 'global' })
      })
    })

    it('typed groups merge over a $groups property key by key, then context fills', async () => {
      const { event, hookSaw } = await sendWithPropertyLayers(
        { event: { $groups: { company: 'property', org: 'property' } }, context: { $groups: { project: 'context' } } },
        { groups: { company: 'typed' } }
      )

      const expected = { company: 'typed', org: 'property', project: 'context' }
      expect(event.properties.$groups).toStrictEqual(expected)
      expect(hookSaw.properties.$groups).toStrictEqual(expected)
    })

    it('typed groups replace a $groups property with its own toJSON, so the fields it hides are never sent', async () => {
      class Redacting {
        constructor(
          readonly company: string,
          readonly secret: string
        ) {}
        toJSON(): Record<string, string> {
          return { company: this.company }
        }
      }
      const { event } = await sendWithPropertyLayers(
        { event: { $groups: new Redacting('property', 'hidden') as any } },
        { groups: { org: 'typed' } }
      )

      expect(event.properties.$groups).toStrictEqual({ org: 'typed' })
      expect(JSON.stringify(event)).not.toContain('hidden')
    })

    describe('SDK values', () => {
      it('fill $lib, $lib_version, $is_server and $geoip_disable when no layer sets them, before beforeSend', async () => {
        const { event, hookSaw } = await sendWithPropertyLayers({})

        const expected = {
          $lib: 'posthog-node',
          $lib_version: version,
          $is_server: true,
          $geoip_disable: true,
        }
        expect(event.properties).toStrictEqual(expected)
        expect(hookSaw.properties).toStrictEqual(expected)
      })

      describe('$lib and $lib_version', () => {
        it.each<[string, Layers, Record<string, JsonType>]>([
          ['no layer sets them', {}, SDK_PAIR],
          ['a $lib alone gets no SDK $lib_version', { event: { $lib: 'my-wrapper' } }, { $lib: 'my-wrapper' }],
          [
            'a $lib alone keeps an odd $lib_version',
            { event: { $lib: 'my-wrapper', $lib_version: null } },
            { $lib: 'my-wrapper', $lib_version: null },
          ],
          ["the SDK's own $lib alone gets the SDK $lib_version", { event: { $lib: 'posthog-node' } }, SDK_PAIR],
          [
            "the SDK's own $lib keeps its $lib_version",
            { event: { $lib: 'posthog-node', $lib_version: '0.0.1' } },
            { $lib: 'posthog-node', $lib_version: '0.0.1' },
          ],
          [
            "the SDK's own $lib replaces an empty $lib_version",
            { event: { $lib: 'posthog-node', $lib_version: '' } },
            SDK_PAIR,
          ],
          [
            "the SDK's own $lib replaces a null $lib_version",
            { event: { $lib: 'posthog-node', $lib_version: null } },
            SDK_PAIR,
          ],
          [
            "the SDK's own $lib replaces a number $lib_version",
            { event: { $lib: 'posthog-node', $lib_version: 6 } },
            SDK_PAIR,
          ],
          ...SOURCES.map((source): [string, Layers, Record<string, JsonType>] => [
            `a lone $lib_version from the ${source} layer is replaced`,
            { [source]: { $lib_version: '9.9.9' } },
            SDK_PAIR,
          ]),
          ['undefined $lib gets both', { event: { $lib: undefined as any } }, SDK_PAIR],
          ['null $lib gets both', { event: { $lib: null, $lib_version: '9.9.9' } }, SDK_PAIR],
          ["'' $lib gets both", { event: { $lib: '' } }, SDK_PAIR],
          ['a whitespace $lib is a $lib, so it gets no SDK $lib_version', { event: { $lib: ' ' } }, { $lib: ' ' }],
          ['a number $lib gets both', { event: { $lib: 5 } }, SDK_PAIR],
          ['a boolean $lib gets both', { event: { $lib: true } }, SDK_PAIR],
          ['an object $lib gets both', { event: { $lib: {} } }, SDK_PAIR],
          ...SOURCES.map((source): [string, Layers, Record<string, JsonType>] => [
            `a pair from the ${source} layer beats the SDK`,
            { [source]: { $lib: 'mine', $lib_version: '1.0.0' } },
            { $lib: 'mine', $lib_version: '1.0.0' },
          ]),
          [
            'the event pair beats context and register()',
            {
              event: { $lib: 'event', $lib_version: '1' },
              context: { $lib: 'context', $lib_version: '2' },
              global: { $lib: 'global', $lib_version: '3' },
            },
            { $lib: 'event', $lib_version: '1' },
          ],
          [
            'a register() $lib alone gets no SDK $lib_version',
            { global: { $lib: 'registered' } },
            { $lib: 'registered' },
          ],
          [
            "the SDK's own $lib from register() gets the SDK $lib_version",
            { global: { $lib: 'posthog-node' } },
            SDK_PAIR,
          ],
          [
            'a non-string $lib on the event leaves the context $lib in place',
            { event: { $lib: null }, context: { $lib: 'context', $lib_version: '2' } },
            { $lib: 'context', $lib_version: '2' },
          ],
          [
            'an empty $lib in context leaves the register() $lib in place',
            { context: { $lib: '' }, global: { $lib: 'global', $lib_version: '3' } },
            { $lib: 'global', $lib_version: '3' },
          ],
          [
            'the layers merge key by key before the SDK fill',
            { event: { $lib: 'event' }, global: { $lib_version: '3' } },
            { $lib: 'event', $lib_version: '3' },
          ],
        ])('%s', async (_label, layers, expected) => {
          const { event, hookSaw } = await sendWithPropertyLayers(layers)

          expect(libPair(event.properties)).toStrictEqual(expected)
          expect(libPair(hookSaw.properties)).toStrictEqual(expected)
        })

        it.each<[string, Record<string, JsonType>, Record<string, JsonType>]>([
          ['a relabeled $lib alone', { $lib: 'relabeled' }, { $lib: 'relabeled', $lib_version: '9.9.9' }],
          ['nothing', {}, { $lib: 'relabeled', $lib_version: '9.9.9' }],
          ['the default posthog-node $lib alone', { $lib: 'posthog-node' }, { $lib: 'posthog-node' }],
          ['an explicit pair', { $lib: 'mine', $lib_version: '1.0.0' }, { $lib: 'mine', $lib_version: '1.0.0' }],
        ])(
          'a relabeled client given %s on the event follows the rule for its own name',
          async (_label, props, expected) => {
            const event = await sendOne((client) => {
              client.getLibraryId = () => 'relabeled'
              client.getLibraryVersion = () => '9.9.9'
              client.capture({ distinctId: 'u', event: 'e', properties: props })
            })

            expect(libPair(event.properties)).toStrictEqual(expected)
          }
        )
      })

      it('beforeSend can change $lib and $lib_version', async () => {
        const event = await sendOne((client) => client.capture({ distinctId: 'u', event: 'e' }), {
          beforeSend: (hookEvent) => {
            Object.assign(hookEvent!.properties!, { $lib: 'hook-lib', $lib_version: 'hook-version' })
            return hookEvent
          },
        })

        expect(event.properties).toMatchObject({ $lib: 'hook-lib', $lib_version: 'hook-version' })
      })

      it('beforeSend can remove $lib and $lib_version', async () => {
        const event = await sendOne((client) => client.capture({ distinctId: 'u', event: 'e' }), {
          beforeSend: (hookEvent) => {
            delete hookEvent!.properties!.$lib
            delete hookEvent!.properties!.$lib_version
            return hookEvent
          },
        })

        expect(event.properties).not.toHaveProperty('$lib')
        expect(event.properties).not.toHaveProperty('$lib_version')
      })

      it.each<[string, (properties: Record<string, any>) => void, Record<string, JsonType>]>([
        ['removing only $lib_version', (p) => delete p.$lib_version, { $lib: 'posthog-node' }],
        ['removing only $lib', (p) => delete p.$lib, { $lib_version: version }],
        ['setting $lib to null', (p) => (p.$lib = null), { $lib: null, $lib_version: version }],
        ['setting $lib alone', (p) => (p.$lib = 'hook-lib'), { $lib: 'hook-lib', $lib_version: version }],
      ])('the SDK never refills after beforeSend, so %s is sent as is', async (_label, edit, expected) => {
        const event = await sendOne((client) => client.capture({ distinctId: 'u', event: 'e' }), {
          beforeSend: (hookEvent) => {
            edit(hookEvent!.properties!)
            return hookEvent
          },
        })

        expect(libPair(event.properties)).toStrictEqual(expected)
      })

      it('reads getLibraryId() and getLibraryVersion() per event', async () => {
        const client = harness.makeClient()
        client.capture({ distinctId: 'u', event: 'before' })
        client.getLibraryId = () => 'relabeled'
        client.getLibraryVersion = () => '9.9.9'
        client.capture({ distinctId: 'u', event: 'after' })
        await client.flush()

        const [before, after] = wireEvents()
        expect(before.properties).toMatchObject({ $lib: 'posthog-node' })
        expect(before.properties.$lib_version).not.toBe('9.9.9')
        expect(after.properties).toMatchObject({ $lib: 'relabeled', $lib_version: '9.9.9' })
      })

      it.each<[string, PostHogOptions, string]>([
        ['isServer: false', { isServer: false }, '$is_server'],
        ['disableGeoip: false', { disableGeoip: false }, '$geoip_disable'],
      ])('%s leaves the value out', async (_label, clientOptions, key) => {
        const { event, hookSaw } = await sendWithPropertyLayers({}, {}, clientOptions)

        expect(event.properties).not.toHaveProperty(key)
        expect(hookSaw.properties).not.toHaveProperty(key)
      })

      const userValueCases = ['$is_server', '$geoip_disable'].flatMap((key) =>
        SOURCES.map((source): [string, Source] => [key, source])
      )
      it.each(userValueCases)('%s set in the %s layer beats the SDK value', async (key, source) => {
        const { event, hookSaw } = await sendWithPropertyLayers({ [source]: { [key]: false } })

        expect(event.properties[key]).toBe(false)
        expect(hookSaw.properties[key]).toBe(false)
      })

      it.each<[string, Layers, boolean]>([
        ['beats context and global', { context: { $geoip_disable: false }, global: { $geoip_disable: false } }, true],
        ["loses to the event's own property", { event: { $geoip_disable: false } }, false],
      ])('a per-call disableGeoip %s', async (_label, layers, expected) => {
        const { event } = await sendWithPropertyLayers(layers, { disableGeoip: true }, { disableGeoip: false })

        expect(event.properties.$geoip_disable).toBe(expected)
      })

      describe('feature flag properties from a flags snapshot', () => {
        it('fill before beforeSend', async () => {
          const { event, hookSaw } = await sendWithPropertyLayers({}, { flags: flagSnapshot() })

          for (const properties of [event.properties, hookSaw.properties]) {
            expect(properties['$feature/x']).toBe('v')
            expect(properties.$active_feature_flags).toStrictEqual(['x'])
          }
        })

        it.each(SOURCES)('lose to the %s layer', async (source) => {
          const userValues = { '$feature/x': 'mine', $active_feature_flags: ['mine'] }
          const { event, hookSaw } = await sendWithPropertyLayers({ [source]: userValues }, { flags: flagSnapshot() })

          expect(event.properties).toMatchObject(userValues)
          expect(hookSaw.properties).toMatchObject(userValues)
        })
      })

      describe('trace ids on $exception', () => {
        it('fill as a pair before beforeSend', async () => {
          const { event, hookSaw } = await sendWithPropertyLayers({}, { event: '$exception' })

          for (const properties of [event.properties, hookSaw.properties]) {
            expect(properties).toMatchObject({ $trace_id: TRACE_ID, $span_id: SPAN_ID })
          }
        })

        const pairCases = ['$trace_id', '$span_id'].flatMap((key) =>
          SOURCES.map((source): [string, Source] => [key, source])
        )
        it.each(pairCases)('a %s in the %s layer stops both', async (key, source) => {
          const { event } = await sendWithPropertyLayers({ [source]: { [key]: 'mine' } }, { event: '$exception' })

          const otherKey = key === '$trace_id' ? '$span_id' : '$trace_id'
          expect(event.properties[key]).toBe('mine')
          expect(event.properties).not.toHaveProperty(otherKey)
        })

        it('are not added to other events', async () => {
          const { event } = await sendWithPropertyLayers({})

          expect(event.properties).not.toHaveProperty('$trace_id')
        })
      })

      describe('$release_id', () => {
        beforeEach(() => {
          vi.stubEnv('POSTHOG_RELEASE_ID', 'injected-release')
        })

        afterEach(() => {
          vi.unstubAllEnvs()
        })

        it('fills before beforeSend', async () => {
          const { event, hookSaw } = await sendWithPropertyLayers({})

          expect(event.properties.$release_id).toBe('injected-release')
          expect(hookSaw.properties.$release_id).toBe('injected-release')
        })

        it('fills on an $exception', async () => {
          const { event } = await sendWithPropertyLayers({}, { event: '$exception' })

          expect(event.properties.$release_id).toBe('injected-release')
        })

        it.each(SOURCES)('loses to the %s layer', async (source) => {
          const { event } = await sendWithPropertyLayers({ [source]: { $release_id: 'mine' } })

          expect(event.properties.$release_id).toBe('mine')
        })

        it('loses to captureException properties', async () => {
          const event = await sendOne((client) =>
            client.captureException(new Error('boom'), { distinctId: 'u', properties: { $release_id: 'mine' } })
          )

          expect(event.properties.$release_id).toBe('mine')
        })

        it('is trimmed', async () => {
          vi.stubEnv('POSTHOG_RELEASE_ID', '  spaced-release  ')

          const { event } = await sendWithPropertyLayers({})

          expect(event.properties.$release_id).toBe('spaced-release')
        })

        it.each([
          ['empty', ''],
          ['whitespace-only', '   '],
        ])('is omitted when the variable is %s', async (_name, value) => {
          vi.stubEnv('POSTHOG_RELEASE_ID', value)

          const { event } = await sendWithPropertyLayers({})

          expect(event.properties).not.toHaveProperty('$release_id')
        })

        it('is read once, when the client is constructed', async () => {
          const client = harness.makeClient()
          vi.stubEnv('POSTHOG_RELEASE_ID', 'later-release')
          client.capture({ distinctId: 'u', event: 'e' })
          await client.flush()

          expect(wireEvents()[0].properties.$release_id).toBe('injected-release')
        })

        it('a beforeSend hook can remove it', async () => {
          const event = await sendOne((client) => client.capture({ distinctId: 'u', event: 'e' }), {
            beforeSend: (hookEvent) => {
              delete hookEvent!.properties!.$release_id
              return hookEvent
            },
          })

          expect(event.properties).not.toHaveProperty('$release_id')
        })

        it.each([
          ['identify', (client: PostHog) => client.identify({ distinctId: 'u', properties: { plan: 'pro' } })],
          ['alias', (client: PostHog) => client.alias({ distinctId: 'u', alias: 'u2' })],
          [
            'groupIdentify',
            (client: PostHog) =>
              client.groupIdentify({ groupType: 'company', groupKey: 'acme', properties: { name: 'Acme' } }),
          ],
        ])('lands on a %s event', async (_name, send) => {
          const event = await sendOne(send)

          expect(event.properties.$release_id).toBe('injected-release')
        })

        it('stays out of $set and $set_once', async () => {
          const event = await sendOne((client) =>
            client.capture({
              distinctId: 'u',
              event: 'e',
              properties: { $set: { plan: 'pro' }, $set_once: { first: true } },
            })
          )

          expect(event.properties.$release_id).toBe('injected-release')
          expect(event.properties.$set).not.toHaveProperty('$release_id')
          expect(event.properties.$set_once).not.toHaveProperty('$release_id')
        })

        it('stays out of $group_set', async () => {
          const event = await sendOne((client) =>
            client.groupIdentify({ groupType: 'company', groupKey: 'acme', properties: { name: 'Acme' } })
          )

          expect(event.properties.$group_set).not.toHaveProperty('$release_id')
        })
      })
    })

    it('beforeSend sees the $bot_pageview rename and has the final say', async () => {
      const seen: HookView[] = []
      const event = await sendOne(
        (client) =>
          client.capture({
            distinctId: 'u',
            event: '$pageview',
            properties: { $raw_user_agent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
          }),
        {
          __previewCaptureBotPageviews: true,
          beforeSend: (hookEvent) => {
            seen.push(structuredClone({ event: hookEvent!.event, properties: hookEvent!.properties! }))
            delete hookEvent!.properties!.$browser_type
            return hookEvent
          },
        }
      )

      expect(seen[0].event).toBe('$bot_pageview')
      expect(seen[0].properties.$browser_type).toBe('bot')
      expect(event.event).toBe('$bot_pageview')
      expect(event.properties).not.toHaveProperty('$browser_type')
    })

    it('beforeSend can remove every SDK value and nothing re-adds it', async () => {
      const event = await sendOne(
        (client) => client.capture({ distinctId: 'u', event: '$exception', flags: flagSnapshot() }),
        {
          beforeSend: (hookEvent) => {
            hookEvent!.properties = {}
            hookEvent!.options = {}
            return hookEvent
          },
        }
      )

      expect(event.properties).toStrictEqual({})
      expect(event.options).toStrictEqual({})
    })

    it.each<[string, Record<string, JsonType>, Record<string, JsonType>]>([
      ['the SDK pair', {}, SDK_PAIR],
      ['a registered $lib alone', { $lib: 'my-wrapper' }, { $lib: 'my-wrapper' }],
    ])('a minimal $feature_flag_called event keeps %s', async (_label, registered, expected) => {
      harness.fetch.mockImplementation(
        apiImplementationV4({
          flags: {
            'test-flag': {
              key: 'test-flag',
              enabled: true,
              variant: undefined,
              reason: { code: 'condition_match', condition_index: 0, description: 'Matched' },
              metadata: { id: 1, version: 1, payload: undefined, has_experiment: false },
            },
          },
          errorsWhileComputingFlags: false,
          minimalFlagCalledEvents: true,
        } as any)
      )
      const event = await sendOne(async (client) => {
        await client.register(registered)
        await client.getFeatureFlag('test-flag', 'u')
      })

      expect(event.event).toBe('$feature_flag_called')
      expect(libPair(event.properties)).toStrictEqual(expected)
    })

    it('a minimal $feature_flag_called event keeps the properties that set options and session fields', async () => {
      harness.fetch.mockImplementation(
        apiImplementationV4({
          flags: {
            'test-flag': {
              key: 'test-flag',
              enabled: true,
              variant: undefined,
              reason: { code: 'condition_match', condition_index: 0, description: 'Matched' },
              metadata: { id: 1, version: 1, payload: undefined, has_experiment: false },
            },
          },
          errorsWhileComputingFlags: false,
          minimalFlagCalledEvents: true,
        } as any)
      )
      const event = await sendOne(async (client) => {
        await client.register({
          $cookieless_mode: true,
          $ignore_sent_at: true,
          $product_tour_id: 'tour',
          $process_person_profile: false,
          $window_id: 'window',
          dropped: 'yes',
        })
        await client.registerOptions({ future_option: 1 })
        await client.withContext({ sessionId: 'session' }, () => client.getFeatureFlag('test-flag', 'u'))
      })

      expect(event.event).toBe('$feature_flag_called')
      expect(event.options).toStrictEqual({
        cookieless_mode: true,
        disable_skew_correction: true,
        product_tour_id: 'tour',
        process_person_profile: false,
        future_option: 1,
      })
      expect(event.session_id).toBe('session')
      expect(event.window_id).toBe('window')
      expect(event.properties).not.toHaveProperty('dropped')
    })
  })

  describe('options', () => {
    it.each<[string, Layers, JsonType]>([
      [
        'the event beats context and global',
        { event: { k: 'event' }, context: { k: 'context' }, global: { k: 'global' } },
        'event',
      ],
      ['context beats global', { context: { k: 'context' }, global: { k: 'global' } }, 'context'],
      ['global fills alone', { global: { k: 'global' } }, 'global'],
      ['a null event option is filled', { event: { k: null }, context: { k: 'context' } }, 'context'],
      ['a null context option is filled', { context: { k: null }, global: { k: 'global' } }, 'global'],
      ['a null option with nothing below stays null', { event: { k: null } }, null],
    ])('%s', async (_label, layers, expected) => {
      const event = await captureWithOptionLayers(layers)

      expect(event.options).toStrictEqual({ k: expected })
    })

    it.each<[string, Layers, JsonType]>([
      ['the personless option fills last', {}, false],
      ['a context option beats the personless option', { context: { process_person_profile: true } }, true],
      ['a global option beats the personless option', { global: { process_person_profile: true } }, true],
    ])('%s', async (_label, layers, expected) => {
      const event = await captureWithOptionLayers(layers, { distinctId: undefined })

      expect(event.options.process_person_profile).toBe(expected)
    })

    it('a global option beats a legacy property on the event', async () => {
      const event = await captureWithOptionLayers(
        { global: { cookieless_mode: true } },
        { properties: { $cookieless_mode: false } }
      )

      expect(event.options).toStrictEqual({ cookieless_mode: true })
      expect(event.properties).not.toHaveProperty('$cookieless_mode')
    })

    it('beforeSend sees the filled options and can remove one', async () => {
      const seen: EventMessage[] = []
      const event = await sendOne(
        async (client) => {
          await client.registerOptions({ cookieless_mode: true, product_tour_id: 'tour' })
          client.capture({ distinctId: 'u', event: 'e' })
        },
        {
          beforeSend: (message) => {
            seen.push(structuredClone(message))
            delete message!.options!.product_tour_id
            return message
          },
        }
      )

      expect(seen[0].options).toStrictEqual({ cookieless_mode: true, product_tour_id: 'tour' })
      expect(event.options).toStrictEqual({ cookieless_mode: true })
    })

    describe('registerOptions', () => {
      it('merges calls, and unregisterOptions removes one key', async () => {
        const event = await sendOne(async (client) => {
          await expect(client.registerOptions({ a: 1, b: 2 })).resolves.toBeUndefined()
          await client.registerOptions({ b: 3, c: 4 })
          await expect(client.unregisterOptions('a')).resolves.toBeUndefined()
          client.capture({ distinctId: 'u', event: 'e' })
        })

        expect(event.options).toStrictEqual({ b: 3, c: 4 })
      })

      it('an event keeps the options it read when it was captured', async () => {
        const event = await sendOne(async (client) => {
          await client.registerOptions({ a: 1 })
          client.capture({ distinctId: 'u', event: 'e' })
          await client.registerOptions({ a: 2 })
          await client.unregisterOptions('a')
        })

        expect(event.options).toStrictEqual({ a: 1 })
      })

      it.each<[string, unknown]>([
        ['an array', ['a']],
        ['a string', 'a'],
        ['a number', 1],
        ['null', null],
      ])('logs one error for %s and ignores it', async (_label, value) => {
        const event = await sendOne(async (client) => {
          await client.registerOptions({ kept: true })
          await client.registerOptions(value as Record<string, JsonType>)
          client.capture({ distinctId: 'u', event: 'e' })
        })

        expect(event.options).toStrictEqual({ kept: true })
        expect(console.error).toHaveBeenCalledTimes(1)
        expect(console.error).toHaveBeenCalledWith('[PostHog] registerOptions takes an object; ignoring the value')
      })
    })

    describe('context options', () => {
      it.each<[string, boolean, Record<string, JsonType>]>([
        ['a nested context inherits and overrides its parent', false, { a: 'outer', b: 'inner', c: 'inner' }],
        ['a fresh context drops its parent', true, { b: 'inner', c: 'inner' }],
      ])('%s', async (_label, fresh, expected) => {
        const event = await sendOne((client) =>
          client.withContext({ options: { a: 'outer', b: 'outer' } }, () =>
            client.withContext(
              { options: { b: 'inner', c: 'inner' } },
              () => client.capture({ distinctId: 'u', event: 'e' }),
              { fresh }
            )
          )
        )

        expect(event.options).toStrictEqual(expected)
      })
    })
  })

  describe('identity', () => {
    /** Sends one event from `send`, inside a context when `context` is given. */
    const sendInContext = (
      send: (client: PostHog) => unknown,
      context?: { distinctId?: string; sessionId?: string; properties?: Record<string, JsonType> }
    ): Promise<any> => sendOne((client) => (context ? client.withContext(context, () => send(client)) : send(client)))

    const BLANK_IDS: [string, string | undefined][] = [
      ['missing', undefined],
      ['empty', ''],
      ['whitespace', ' \t '],
    ]

    it.each(BLANK_IDS)('a %s distinct id takes the context id', async (_label, distinctId) => {
      const event = await sendInContext((client) => client.capture({ distinctId, event: 'e' }), { distinctId: 'ctx' })

      expect(event.distinct_id).toBe('ctx')
      expect(event.options).toStrictEqual({})
    })

    it.each(BLANK_IDS)('a %s distinct id with no context id becomes a personless v7 id', async (_label, distinctId) => {
      const event = await sendInContext((client) => client.capture({ distinctId, event: 'e' }), { distinctId: '  ' })

      expect(event.distinct_id).toMatch(UUID_V7)
      expect(event.options).toStrictEqual({ process_person_profile: false })
    })

    it("the caller's process_person_profile beats the personless option", async () => {
      const event = await sendInContext((client) =>
        client.capture({ event: 'e', options: { process_person_profile: true } })
      )

      expect(event.distinct_id).toMatch(UUID_V7)
      expect(event.options).toStrictEqual({ process_person_profile: true })
    })

    it.each<[string, Record<string, JsonType>, string | undefined]>([
      ['fills an unset $session_id', {}, 'ctx-session'],
      ["loses to the event's own $session_id", { $session_id: 'event-session' }, 'event-session'],
      ['loses to a null $session_id', { $session_id: null }, undefined],
    ])('the context session %s', async (_label, properties, expected) => {
      const event = await sendInContext((client) => client.capture({ distinctId: 'u', event: 'e', properties }), {
        sessionId: 'ctx-session',
      })

      expect(event.session_id).toBe(expected)
    })

    describe('groupIdentify', () => {
      it.each<[string, string | undefined, string | undefined, string]>([
        ["uses the caller's id", 'caller', 'ctx', 'caller'],
        ['uses the context id when the caller gives a blank one', '  ', 'ctx', 'ctx'],
        ['falls back to $<type>_<key>', undefined, undefined, '$company_acme'],
      ])('%s', async (_label, distinctId, contextId, expected) => {
        const event = await sendInContext(
          (client) => client.groupIdentify({ groupType: 'company', groupKey: 'acme', distinctId }),
          { distinctId: contextId, sessionId: 'ctx-session' }
        )

        expect(event.distinct_id).toBe(expected)
        // Every id here, including `$<type>_<key>`, is not SDK-generated, so the event keeps its person default.
        expect(event.options).toStrictEqual({ process_person_profile: true })
        expect(event).not.toHaveProperty('session_id')
      })
    })

    describe('alias', () => {
      it('never takes its target from context or register()', async () => {
        const event = await sendOne(async (client) => {
          await client.register({ alias: 'global-target' })
          client.withContext({ properties: { alias: 'context-target' } }, () =>
            client.alias({ distinctId: 'u', alias: undefined as unknown as string })
          )
        })

        expect(event.properties).not.toHaveProperty('alias')
      })

      it('takes its own distinct id from context and reports it in properties', async () => {
        const event = await sendInContext((client) => client.alias({ distinctId: '', alias: 'anon' }), {
          distinctId: 'ctx',
          sessionId: 'ctx-session',
        })

        expect(event.distinct_id).toBe('ctx')
        expect(event.properties).toMatchObject({ distinct_id: 'ctx', alias: 'anon' })
        expect(event.session_id).toBe('ctx-session')
      })
    })

    describe('identify', () => {
      it('puts context properties in the event properties, not in $set, and sends no empty $set_once', async () => {
        const event = await sendInContext(
          (client) => client.identify({ distinctId: 'u', properties: { plan: 'pro' } }),
          { properties: { region: 'eu' } }
        )

        expect(event.properties.$set).toStrictEqual({ plan: 'pro' })
        expect(event.properties.region).toBe('eu')
        expect(event.properties).not.toHaveProperty('$set_once')
      })

      it('sends only $set and $set_once when the caller gives $set', async () => {
        const event = await sendInContext((client) =>
          client.identify({ distinctId: 'u', properties: { $set: { a: 1 }, $set_once: { b: 2 }, other: 3 } })
        )

        expect(event.properties).toMatchObject({ $set: { a: 1 }, $set_once: { b: 2 } })
        expect(event.properties).not.toHaveProperty('other')
      })
    })
  })

  describe('layers reach every message type', () => {
    const MESSAGE_TYPES: [string, (client: PostHog) => unknown, string][] = [
      ['capture', (c) => c.capture({ distinctId: 'u', event: 'e' }), ANALYTICS_CAPTURE_PATH],
      ['captureAi', (c) => c.captureAi({ distinctId: 'u', event: '$ai_span' }), AI_CAPTURE_PATH],
      ['captureException', (c) => c.captureException(new Error('boom'), { distinctId: 'u' }), ANALYTICS_CAPTURE_PATH],
      ['identify', (c) => c.identify({ distinctId: 'u', properties: { a: 1 } }), ANALYTICS_CAPTURE_PATH],
      ['identifyImmediate', (c) => c.identifyImmediate({ distinctId: 'u' }), ANALYTICS_CAPTURE_PATH],
      ['alias', (c) => c.alias({ distinctId: 'u', alias: 'anon' }), ANALYTICS_CAPTURE_PATH],
      ['aliasImmediate', (c) => c.aliasImmediate({ distinctId: 'u', alias: 'anon' }), ANALYTICS_CAPTURE_PATH],
      ['groupIdentify', (c) => c.groupIdentify({ groupType: 'company', groupKey: 'acme' }), ANALYTICS_CAPTURE_PATH],
      [
        'groupIdentifyImmediate',
        (c) => c.groupIdentifyImmediate({ groupType: 'company', groupKey: 'acme' }),
        ANALYTICS_CAPTURE_PATH,
      ],
      ['captureAiImmediate', (c) => c.captureAiImmediate({ distinctId: 'u', event: '$ai_span' }), AI_CAPTURE_PATH],
      [
        'setPersonProperties',
        (c) => c.setPersonProperties({ distinctId: 'u', properties: { a: 1 } }),
        ANALYTICS_CAPTURE_PATH,
      ],
      [
        'unsetPersonProperties',
        (c) => c.unsetPersonProperties({ distinctId: 'u', properties: ['a'] }),
        ANALYTICS_CAPTURE_PATH,
      ],
      ['captureImmediate', (c) => c.captureImmediate({ distinctId: 'u', event: 'e' }), ANALYTICS_CAPTURE_PATH],
      [
        'captureExceptionImmediate',
        (c) => c.captureExceptionImmediate(new Error('boom'), { distinctId: 'u' }),
        ANALYTICS_CAPTURE_PATH,
      ],
    ]

    it.each(MESSAGE_TYPES)('%s', async (_method, send, path) => {
      const event = await sendOne(
        async (client) => {
          await client.register({ global_prop: 'g' })
          await client.registerOptions({ global_option: 'g' })
          return client.withContext({ properties: { context_prop: 'c' }, options: { context_option: 'c' } }, () =>
            send(client)
          )
        },
        undefined,
        path
      )

      expect(event.properties).toMatchObject({ global_prop: 'g', context_prop: 'c', $is_server: true })
      expect(libPair(event.properties)).toStrictEqual(SDK_PAIR)
      expect(event.options).toMatchObject({ global_option: 'g', context_option: 'c' })
    })

    it.each(MESSAGE_TYPES)(
      '%s sends a context $lib alone, without the SDK $lib_version',
      async (_method, send, path) => {
        const event = await sendOne(
          (client) => client.withContext({ properties: { $lib: 'my-wrapper' } }, () => send(client)),
          undefined,
          path
        )

        expect(libPair(event.properties)).toStrictEqual({ $lib: 'my-wrapper' })
      }
    )
  })

  describe('captureException', () => {
    const EXCEPTION_UUID = '0191c0a2-6f3c-7a8e-9b1d-2c3e4f5a6b7c'
    const DEPRECATION_ERROR = (method: string): string =>
      `[PostHog] ${method}(error, distinctId, properties) is deprecated: pass an object instead, e.g. ` +
      `${method}(error, { distinctId, properties }). The old form will be removed in the next major version.`

    /** The client typed with the 5.x positional signatures, which only work at runtime. */
    const legacy = (
      client: PostHog
    ): {
      captureException(error: unknown, ...args: unknown[]): void
      captureExceptionImmediate(error: unknown, ...args: unknown[]): Promise<void>
    } => client as any

    beforeEach(() => {
      _resetDeprecationWarningsForTests()
    })

    it.each<[string, (client: PostHog, options: CaptureExceptionOptions) => unknown]>([
      ['captureException', (c, options) => c.captureException(new Error('boom'), options)],
      ['captureExceptionImmediate', (c, options) => c.captureExceptionImmediate(new Error('boom'), options)],
    ])('%s sends every field of the options object', async (_method, send) => {
      const event = await sendOne((client) =>
        send(client, {
          distinctId: 'u',
          properties: { custom: 1 },
          options: { product_tour_id: 'tour' },
          uuid: EXCEPTION_UUID,
          flags: flagSnapshot(),
          level: 'warning',
        })
      )

      expect(event).toMatchObject({ event: '$exception', distinct_id: 'u', uuid: EXCEPTION_UUID })
      expect(event.options).toStrictEqual({ product_tour_id: 'tour' })
      expect(event.properties).toMatchObject({
        custom: 1,
        '$feature/x': 'v',
        $active_feature_flags: ['x'],
        $exception_level: 'warning',
      })
      expect(event.properties.$exception_list[0]).toMatchObject({ type: 'Error', value: 'boom' })
      expect(console.error).not.toHaveBeenCalled()
    })

    it.each<[string, CaptureExceptionOptions | undefined, string]>([
      ['no options', undefined, 'error'],
      ['no level', { distinctId: 'u' }, 'error'],
      ['level fatal', { level: 'fatal' }, 'fatal'],
      ['level debug', { level: 'debug' }, 'debug'],
      ['an alias of fatal', { level: 'critical' as CaptureExceptionOptions['level'] }, 'fatal'],
      ['an upper-case level', { level: 'WARNING' as CaptureExceptionOptions['level'] }, 'warning'],
      ['an alias of warning', { level: 'warn' as CaptureExceptionOptions['level'] }, 'warning'],
      ['an unknown level', { level: 'bogus' as CaptureExceptionOptions['level'] }, 'error'],
      ['level with a $exception_level property', { level: 'info', properties: { $exception_level: 'fatal' } }, 'info'],
    ])('sends $exception_level for %s', async (_label, options, expected) => {
      const event = await sendOne((client) => client.captureException(new Error('boom'), options))

      expect(event.properties.$exception_level).toBe(expected)
    })

    it('an event with no distinct id is personless', async () => {
      const event = await sendOne((client) => client.captureException(new Error('boom'), { properties: { a: 1 } }))

      expect(event.distinct_id).toMatch(UUID_V7)
      expect(event.options).toStrictEqual({ process_person_profile: false })
      expect(event.properties.a).toBe(1)
    })

    describe('the 5.x positional form', () => {
      it('captureException(error, distinctId, properties, uuid, flags) still sends every value', async () => {
        const event = await sendOne((client) =>
          legacy(client).captureException(new Error('boom'), 'u', { custom: 1 }, EXCEPTION_UUID, flagSnapshot())
        )

        expect(event).toMatchObject({ distinct_id: 'u', uuid: EXCEPTION_UUID })
        expect(event.properties).toMatchObject({ custom: 1, '$feature/x': 'v', $exception_level: 'error' })
        expect(console.error).toHaveBeenCalledTimes(1)
        expect(console.error).toHaveBeenCalledWith(DEPRECATION_ERROR('captureException'))
      })

      it('captureExceptionImmediate(error, distinctId, properties, flags) still sends every value', async () => {
        const event = await sendOne((client) =>
          legacy(client).captureExceptionImmediate(new Error('boom'), 'u', { custom: 1 }, flagSnapshot())
        )

        expect(event.distinct_id).toBe('u')
        expect(event.properties).toMatchObject({ custom: 1, '$feature/x': 'v' })
        expect(console.error).toHaveBeenCalledWith(DEPRECATION_ERROR('captureExceptionImmediate'))
      })

      it('an undefined distinct id with properties still sends the properties', async () => {
        const event = await sendOne((client) =>
          legacy(client).captureException(new Error('boom'), undefined, { custom: 1 })
        )

        expect(event.distinct_id).toMatch(UUID_V7)
        expect(event.properties.custom).toBe(1)
        expect(console.error).toHaveBeenCalledTimes(1)
      })

      it('logs the deprecation error once per method per process', async () => {
        const client = harness.makeClient()
        legacy(client).captureException(new Error('one'), 'u')
        legacy(client).captureException(new Error('two'), 'u', { a: 1 })
        await legacy(client).captureExceptionImmediate(new Error('three'), 'u')
        await legacy(client).captureExceptionImmediate(new Error('four'), 'u')
        await client.flush()

        expect(wireEvents()).toHaveLength(4)
        expect((console.error as vi.Mock).mock.calls).toEqual([
          [DEPRECATION_ERROR('captureException')],
          [DEPRECATION_ERROR('captureExceptionImmediate')],
        ])
      })

      it('warns once when arguments follow the options object, and ignores them', async () => {
        const client = harness.makeClient()
        legacy(client).captureException(new Error('one'), { distinctId: 'u' }, { ignored: 1 })
        legacy(client).captureException(new Error('two'), { distinctId: 'u' }, { ignored: 2 })
        await client.flush()

        const events = wireEvents()
        expect(events.map((event) => event.distinct_id)).toEqual(['u', 'u'])
        expect(events.every((event) => !('ignored' in event.properties))).toBe(true)
        expect(console.warn).toHaveBeenCalledWith(
          '[PostHog] captureException(error, options) ignores the arguments after the options object.'
        )
        expect(
          (console.warn as vi.Mock).mock.calls.filter((call) => String(call[0]).includes('ignores the arguments'))
        ).toHaveLength(1)
      })
    })

    describe('reserved properties', () => {
      it.each([
        '$exception_source',
        '$debug_images',
        '$exception_types',
        '$exception_values',
        '$exception_sources',
        '$exception_functions',
        '$exception_fingerprint_version',
        '$exception_fingerprint_record',
        '$exception_issue_id',
        '$exception_release',
        '$cymbal_errors',
      ])('cannot set %s', async (key) => {
        const event = await sendOne((client) =>
          client.captureException(new Error('boom'), { distinctId: 'u', properties: { [key]: 'caller' } })
        )

        expect(event.properties).not.toHaveProperty(key)
      })

      it('cannot replace $exception_list or $exception_level, and keep other properties', async () => {
        const event = await sendOne((client) =>
          client.captureException(new Error('boom'), {
            distinctId: 'u',
            properties: {
              $exception_list: 'caller',
              $exception_level: 'fatal',
              $exception_fingerprint: 'custom',
              custom: 1,
            },
          })
        )

        expect(event.properties.$exception_list[0]).toMatchObject({ type: 'Error', value: 'boom' })
        expect(event.properties.$exception_level).toBe('error')
        expect(event.properties).toMatchObject({ $exception_fingerprint: 'custom', custom: 1 })
      })
    })
  })
})
