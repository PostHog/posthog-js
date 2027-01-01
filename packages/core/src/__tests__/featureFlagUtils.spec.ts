import {
  getFlagValuesFromFlags,
  getPayloadsFromFlags,
  getFeatureFlagValue,
  normalizeFlagsResponse,
  createFlagsResponseFromFlagsAndPayloads,
  flagDetailsToResults,
  minimizeFlagCalledEventProperties,
  minimalFlagCalledEventsKeepOf,
  isMinimalFlagCalledEventsOn,
  MINIMAL_FLAG_CALLED_EVENT_CLIENT_PROPERTIES,
} from '@/featureFlagUtils'
import { PostHogFlagsResponse, FeatureFlagDetail, FeatureFlagResult } from '@/types'

describe('featureFlagUtils', () => {
  describe('getFeatureFlagValue', () => {
    it('should return variant if present', () => {
      const flag: FeatureFlagDetail = {
        key: 'test-flag',
        enabled: true,
        variant: 'test-variant',
        reason: undefined,
        metadata: { id: 1, version: undefined, description: undefined, payload: undefined },
      }
      expect(getFeatureFlagValue(flag)).toBe('test-variant')
    })

    it('should return enabled if no variant', () => {
      const flag1: FeatureFlagDetail = {
        key: 'test-flag-1',
        enabled: true,
        variant: undefined,
        reason: undefined,
        metadata: { id: 1, version: undefined, description: undefined, payload: undefined },
      }
      const flag2: FeatureFlagDetail = {
        key: 'test-flag-2',
        enabled: false,
        variant: undefined,
        reason: undefined,
        metadata: { id: 2, version: undefined, description: undefined, payload: undefined },
      }
      expect(getFeatureFlagValue(flag1)).toBe(true)
      expect(getFeatureFlagValue(flag2)).toBe(false)
    })

    it('should return undefined if neither variant nor enabled', () => {
      const flag: FeatureFlagDetail = {
        key: 'test-flag',
        enabled: false,
        variant: undefined,
        reason: undefined,
        metadata: { id: 1, version: undefined, description: undefined, payload: undefined },
      }
      expect(getFeatureFlagValue(flag)).toBe(false)
    })
  })

  describe('getFlagValuesFromFlags', () => {
    it('should extract flag values from flags', () => {
      const flags: Record<string, FeatureFlagDetail> = {
        'flag-1': {
          key: 'flag-1',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 1, version: undefined, description: undefined, payload: undefined },
        },
        'flag-2': {
          key: 'flag-2',
          enabled: false,
          variant: undefined,
          reason: undefined,
          metadata: { id: 2, version: undefined, description: undefined, payload: undefined },
        },
        'flag-3': {
          key: 'flag-3',
          enabled: true,
          variant: 'test-variant',
          reason: undefined,
          metadata: { id: 3, version: undefined, description: undefined, payload: undefined },
        },
      }

      expect(getFlagValuesFromFlags(flags)).toEqual({
        'flag-1': true,
        'flag-2': false,
        'flag-3': 'test-variant',
      })
    })

    it('should handle empty flags object', () => {
      expect(getFlagValuesFromFlags({})).toEqual({})
    })
  })

  describe('createFlagsResponseFromFlagsAndPayloads', () => {
    it('should preserve explicitly false feature flags', () => {
      const result = createFlagsResponseFromFlagsAndPayloads({ enabled: true, disabled: false }, {})

      expect(result.featureFlags).toEqual({ enabled: true, disabled: false })
      expect(result.flags.disabled).toMatchObject({ key: 'disabled', enabled: false })
    })
  })

  describe('getPayloadsFromFlags', () => {
    it('should extract payloads from enabled flags with metadata', () => {
      const flags: Record<string, FeatureFlagDetail> = {
        'flag-with-object-payload': {
          key: 'flag-with-object-payload',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 1, version: undefined, description: undefined, payload: '{"key": "value"}' },
        },
        'flag-with-single-item-array-payload': {
          key: 'flag-with-single-item-array-payload',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 1, version: undefined, description: undefined, payload: '[5]' },
        },
        'flag-with-array-payload': {
          key: 'flag-with-array-payload',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 1, version: undefined, description: undefined, payload: '[1, 2, 3]' },
        },
        'disabled-flag': {
          key: 'disabled-flag',
          enabled: false,
          variant: undefined,
          reason: undefined,
          metadata: { id: 2, version: undefined, description: undefined, payload: undefined },
        },
        'enabled-flag-no-payload': {
          key: 'enabled-flag-no-payload',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 3, version: undefined, description: undefined, payload: undefined },
        },
      }

      expect(getPayloadsFromFlags(flags)).toEqual({
        'flag-with-object-payload': { key: 'value' },
        'flag-with-single-item-array-payload': [5],
        'flag-with-array-payload': [1, 2, 3],
      })
    })

    it('should handle empty flags object', () => {
      expect(getPayloadsFromFlags({})).toEqual({})
    })

    it('should handle flags with no payloads', () => {
      const flags: Record<string, FeatureFlagDetail> = {
        'flag-1': {
          key: 'flag-1',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 1, version: undefined, description: undefined, payload: undefined },
        },
        'flag-2': {
          key: 'flag-2',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: { id: 2, version: undefined, description: undefined, payload: undefined },
        },
      }

      expect(getPayloadsFromFlags(flags)).toEqual({})
    })
  })

  describe('flagDetailsToResults', () => {
    const detail = (
      key: string,
      enabled: boolean,
      variant: string | undefined,
      payload: string | undefined
    ): FeatureFlagDetail => ({
      key,
      enabled,
      variant,
      reason: undefined,
      metadata: { id: 1, version: undefined, description: undefined, payload },
    })

    it.each<[string, Record<string, FeatureFlagDetail>, FeatureFlagResult[]]>([
      [
        'projects details into results and decodes payloads',
        { bool: detail('bool', true, undefined, '{"color":"blue"}'), variant: detail('variant', true, 'v1', '[5]') },
        [
          { key: 'bool', enabled: true, variant: undefined, payload: { color: 'blue' } },
          { key: 'variant', enabled: true, variant: 'v1', payload: [5] },
        ],
      ],
      [
        'includes disabled flags as enabled: false with a null payload',
        { off: detail('off', false, undefined, undefined) },
        [{ key: 'off', enabled: false, variant: undefined, payload: null }],
      ],
      ['returns an empty array for no flags', {}, []],
    ])('%s', (_name, flags, expected) => {
      expect(flagDetailsToResults(flags)).toEqual(expected)
    })
  })

  describe('normalizeFlagsResponse', () => {
    it.each([false, 0, null, '', '"quoted"', { enabled: false }, [0, null]])(
      'preserves the legacy payload %j when creating flag details',
      (payload) => {
        const result = normalizeFlagsResponse({
          featureFlags: { checkout: 'control', absent: true },
          featureFlagPayloads: { checkout: JSON.stringify(payload) },
        })

        expect(result.featureFlagPayloads.checkout).toEqual(payload)
        expect(result.flags.checkout.metadata?.payload).toBe(JSON.stringify(payload))
        expect(result.flags.absent.metadata?.payload).toBeUndefined()
      }
    )

    it('should convert v4 response to v1 format', () => {
      const v4Response: PostHogFlagsResponse = {
        flags: {
          'flag-1': {
            key: 'flag-1',
            enabled: true,
            variant: undefined,
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: '{"key":"value1"}',
              description: undefined,
            },
          },
          'flag-2': {
            key: 'flag-2',
            enabled: true,
            variant: 'variant-1',
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: '{"key":"value2"}',
              description: undefined,
            },
          },
          'flag-3': {
            key: 'flag-3',
            enabled: false,
            variant: undefined,
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: undefined,
              description: undefined,
            },
          },
        },
        errorsWhileComputingFlags: false,
        featureFlags: {},
        featureFlagPayloads: {},
      }

      const result = normalizeFlagsResponse(v4Response)

      expect(result).toEqual({
        featureFlags: {
          'flag-1': true,
          'flag-2': 'variant-1',
          'flag-3': false,
        },
        featureFlagPayloads: {
          'flag-1': { key: 'value1' },
          'flag-2': { key: 'value2' },
        },
        flags: v4Response.flags,
        errorsWhileComputingFlags: false,
      })
    })

    it('should convert v1 response to v4 format', () => {
      const v1Response: Omit<PostHogFlagsResponse, 'flags'> = {
        featureFlags: {
          'flag-1': true,
          'flag-2': 'variant-1',
          'flag-3': false,
        },
        featureFlagPayloads: {
          'flag-1': { key: 'value1' },
          'flag-2': { key: 'value2' },
        },
        errorsWhileComputingFlags: false,
      }

      const result = normalizeFlagsResponse(v1Response)

      expect(result).toEqual({
        featureFlags: {
          'flag-1': true,
          'flag-2': 'variant-1',
          'flag-3': false,
        },
        featureFlagPayloads: {
          'flag-1': { key: 'value1' },
          'flag-2': { key: 'value2' },
        },
        flags: {
          'flag-1': {
            key: 'flag-1',
            enabled: true,
            variant: undefined,
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: '{"key":"value1"}',
              description: undefined,
            },
          },
          'flag-2': {
            key: 'flag-2',
            enabled: true,
            variant: 'variant-1',
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: '{"key":"value2"}',
              description: undefined,
            },
          },
          'flag-3': {
            key: 'flag-3',
            enabled: false,
            variant: undefined,
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: undefined,
              description: undefined,
            },
          },
        },
        errorsWhileComputingFlags: false,
      })
    })

    it('should handle empty flags and payloads', () => {
      const v1Response: Omit<PostHogFlagsResponse, 'flags'> = {
        featureFlags: {},
        featureFlagPayloads: {},
        errorsWhileComputingFlags: false,
      }

      const result = normalizeFlagsResponse(v1Response)

      expect(result).toEqual({
        featureFlags: {},
        featureFlagPayloads: {},
        flags: {},
        errorsWhileComputingFlags: false,
      })
    })

    it('should preserve additional fields', () => {
      const v1Response: Omit<PostHogFlagsResponse, 'flags'> = {
        featureFlags: {
          'flag-1': true,
        },
        featureFlagPayloads: {
          'flag-1': { key: 'value1' },
        },
        errorsWhileComputingFlags: false,
        sessionRecording: true,
        quotaLimited: ['feature_flags'],
        requestId: 'test-request-id',
      }

      const result = normalizeFlagsResponse(v1Response)

      expect(result).toEqual({
        featureFlags: {
          'flag-1': true,
        },
        featureFlagPayloads: {
          'flag-1': { key: 'value1' },
        },
        flags: {
          'flag-1': {
            key: 'flag-1',
            enabled: true,
            variant: undefined,
            reason: undefined,
            metadata: {
              id: undefined,
              version: undefined,
              payload: '{"key":"value1"}',
              description: undefined,
            },
          },
        },
        errorsWhileComputingFlags: false,
        sessionRecording: true,
        quotaLimited: ['feature_flags'],
        requestId: 'test-request-id',
      })
    })
  })
  describe('minimizeFlagCalledEventProperties', () => {
    const clientProperties = Object.fromEntries(
      MINIMAL_FLAG_CALLED_EVENT_CLIENT_PROPERTIES.map((key) => [key, `value-for-${key}`])
    )
    const flagCall = { $feature_flag: 'test-flag', $feature_flag_response: true, $feature_flag_has_experiment: false }

    it('keeps the client-only properties on an event without the server marker', () => {
      expect(minimizeFlagCalledEventProperties({ ...flagCall, ...clientProperties })).toEqual({
        ...flagCall,
        ...clientProperties,
      })
    })

    // `JSON.parse` makes `__proto__` an own property, which an object literal does not.
    it.each<[string, string, string[], [string, unknown][]]>([
      [
        'an ordinary listed key the event has',
        '{"environment":"staging"}',
        ['environment'],
        [['environment', 'staging']],
      ],
      ['an ordinary key that is not listed', '{"environment":"staging"}', [], []],
      ['a listed key the event lacks', '{}', ['environment'], []],
      ['a listed key that differs in case', '{"environment":"staging"}', ['Environment'], []],
      ['a listed key whose value is null', '{"environment":null}', ['environment'], [['environment', null]]],
      ['a listed inherited member the event lacks', '{}', ['toString', 'constructor'], []],
      ['a listed own key named like an inherited member', '{"toString":"mine"}', ['toString'], [['toString', 'mine']]],
      ['a listed __proto__ the event lacks', '{}', ['__proto__'], []],
      ['a listed own __proto__ holding a string', '{"__proto__":"staging"}', ['__proto__'], [['__proto__', 'staging']]],
      [
        'a listed own __proto__ holding an object',
        '{"__proto__":{"inherited":true}}',
        ['__proto__'],
        [['__proto__', { inherited: true }]],
      ],
      ['an own __proto__ that is not listed', '{"__proto__":"staging"}', ['environment'], []],
      [
        'an own __proto__ listed with other keys',
        '{"__proto__":{"inherited":true},"environment":"staging"}',
        ['environment', 'toString', '__proto__'],
        [
          ['environment', 'staging'],
          ['__proto__', { inherited: true }],
        ],
      ],
    ])('keeps %s only as an own property of the event', (_, json, keys, kept) => {
      const minimal = minimizeFlagCalledEventProperties({ ...flagCall, ...JSON.parse(json) }, keys)

      expect(Object.entries(minimal)).toEqual([...Object.entries(flagCall), ...kept])
      expect(Object.getPrototypeOf(minimal)).toBe(Object.prototype)
      expect((minimal as any).inherited).toBeUndefined()
    })

    it('does not keep a listed key whose value is undefined', () => {
      const minimal = minimizeFlagCalledEventProperties({ ...flagCall, environment: undefined }, ['environment'])

      expect(Object.keys(minimal)).toEqual(Object.keys(flagCall))
    })

    it.each([
      ['strips the client-only properties', [], {}],
      ['keeps a listed client-only property', ['$current_url'], { $current_url: clientProperties.$current_url }],
    ])('%s from an event marked as a server event', (_, keys, kept) => {
      const event = { ...flagCall, ...clientProperties, $is_server: true }

      expect(minimizeFlagCalledEventProperties(event, keys)).toEqual({ ...flagCall, $is_server: true, ...kept })
    })
  })

  describe('minimalFlagCalledEventsKeepOf', () => {
    /* eslint-disable no-sparse-arrays */
    it.each<[string, unknown, string[]]>([
      ['an absent field', undefined, []],
      ['null', null, []],
      ['the boolean true', true, []],
      ['a string', 'environment', []],
      ['an object with a length', { 0: 'environment', length: 1 }, []],
      ['an empty array', [], []],
      ['an array of strings', ['environment', 'realm'], ['environment', 'realm']],
      ['an array with a non-string entry', ['environment', 42], []],
      ['an array with a null entry', ['environment', null], []],
      ['an array of one empty slot', Array(1), []],
      ['an array with an empty slot between strings', ['environment', , 'realm'], []],
      ['an array with a trailing empty slot', Object.assign(['environment'], { length: 2 }), []],
    ])('reads %s', (_, value, expected) => {
      const keep = minimalFlagCalledEventsKeepOf(value)

      expect(keep).toEqual(expected)
      expect(isMinimalFlagCalledEventsOn(undefined, keep)).toBe(expected.length > 0)
    })
    /* eslint-enable no-sparse-arrays */

    it.each<[string, (list: unknown[]) => void]>([
      ['emptied', (list) => (list.length = 0)],
      ['given another entry', (list) => list.push('plan')],
      ['given a replaced entry', (list) => (list[0] = 'plan')],
      ['given a non-string entry', (list) => (list[0] = 42)],
    ])('keeps the keys it read when the source array is later %s', (_, mutate) => {
      const source: unknown[] = ['environment', 'realm']
      const keep = minimalFlagCalledEventsKeepOf(source)

      mutate(source)

      expect(keep).toEqual(['environment', 'realm'])
    })
  })
})
