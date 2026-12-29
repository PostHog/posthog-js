import { createHash } from 'node:crypto'

import { PostHogOptions } from '@/types'
import { PostHog } from '@/entrypoints/index.node'
import {
  matchProperty,
  InconclusiveMatchError,
  relativeDateParseForFeatureFlagMatching,
  parseSemver,
} from '@/extensions/feature-flags/feature-flags'
import { anyFlagsCall, anyLocalEvalCall, apiImplementation, waitForPromises } from './utils'

vi.spyOn(console, 'debug').mockImplementation()

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

const posthogImmediateResolveOptions: PostHogOptions = {
  fetchRetryCount: 0,
}

describe('local evaluation', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    // ensure clean shutdown & no test interdependencies
    await posthog.shutdown()
  })

  it.each(['not_icontains', 'not_starts_with', 'not_ends_with', 'not_regex', 'is_not', 'regex', 'gt'])(
    'falls back remotely for undefined with %s unless local-only evaluation is requested',
    async (operator) => {
      const flags = {
        flags: [
          {
            id: 1,
            name: 'Beta Feature',
            key: 'person-flag',
            active: true,
            filters: {
              groups: [
                {
                  properties: [{ key: 'latestBuildVersion', type: 'person', value: '23', operator }],
                  rollout_percentage: 100,
                },
              ],
            },
          },
        ],
      }
      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: flags, decideFlags: { 'person-flag': 'server-fallback' } })
      )

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })
      const personProperties = { latestBuildVersion: undefined, retained: 'value', explicitNull: null }

      expect(
        await posthog.getFeatureFlag('person-flag', 'some-distinct-id', {
          personProperties,
          onlyEvaluateLocally: true,
        })
      ).toBeUndefined()
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

      expect(await posthog.getFeatureFlag('person-flag', 'some-distinct-id', { personProperties })).toEqual(
        'server-fallback'
      )
      const flagsCalls = mockedFetch.mock.calls.filter(([url]) => url === 'http://example.com/flags/?v=4')
      expect(flagsCalls).toHaveLength(1)
      const requestBody = JSON.parse(flagsCalls[0][1]?.body as string)
      expect(requestBody.person_properties).toEqual({ retained: 'value', explicitNull: null })
      expect(requestBody.person_properties).not.toHaveProperty('latestBuildVersion')
    }
  )

  it('evaluates numeric person properties with comparison operators', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'numeric-person-flag',
          active: true,
          filters: {
            groups: [
              {
                variant: null,
                properties: [
                  {
                    key: 'age',
                    type: 'person',
                    value: 21,
                    operator: 'gt',
                  },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('numeric-person-flag', 'some-distinct-id', {
        personProperties: { age: 30 },
      })
    ).toEqual(true)

    expect(
      await posthog.getFeatureFlag('numeric-person-flag', 'some-distinct-id', {
        personProperties: { age: 18 },
      })
    ).toEqual(false)

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
  })

  it('locally evaluates person distinct_id conditions without sending it in remote person properties', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Distinct ID Feature',
          key: 'distinct-id-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'distinct_id', type: 'person', value: 'some-distinct-id', operator: 'exact' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getFeatureFlag('distinct-id-flag', 'some-distinct-id')).toEqual(true)
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  describe('holdouts', () => {
    // Mirrors the server: a holdout is resolved before the release conditions, so a held-out
    // value is excluded from the flag's targeting rather than bucketed into a variant.
    const holdoutFlag = (exclusionPercentage?: number, rolloutPercentage = 100): any => ({
      flags: [
        {
          id: 1,
          name: 'Experiment Flag',
          key: 'experiment-flag',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: rolloutPercentage }],
            multivariate: {
              variants: [
                { key: 'control', rollout_percentage: 50 },
                { key: 'test', rollout_percentage: 50 },
              ],
            },
            ...(exclusionPercentage === undefined
              ? {}
              : { holdout: { id: 727, exclusion_percentage: exclusionPercentage } }),
          },
        },
      ],
    })

    const newPosthog = (): PostHog =>
      new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

    const distinctIds = Array.from({ length: 20 }, (_, index) => `user_${index + 1}`)

    it('excludes every distinct id at 100%', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: holdoutFlag(100) }))
      posthog = newPosthog()

      for (const distinctId of distinctIds.slice(0, 5)) {
        expect(await posthog.getFeatureFlag('experiment-flag', distinctId)).toEqual('holdout-727')
      }
    })

    it('excludes nobody at 0%', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: holdoutFlag(0) }))
      posthog = newPosthog()

      for (const distinctId of distinctIds.slice(0, 5)) {
        expect(['control', 'test']).toContain(await posthog.getFeatureFlag('experiment-flag', distinctId))
      }
    })

    it('is resolved before the release conditions', async () => {
      // The flag releases to nobody, so without the holdout this returns false.
      mockedFetch.mockImplementation(apiImplementation({ localFlags: holdoutFlag(100, 0) }))
      posthog = newPosthog()

      expect(await posthog.getFeatureFlag('experiment-flag', 'user_1')).toEqual('holdout-727')
    })

    // A holdout we cannot interpret must fall through to normal evaluation. The damaging
    // reading is the opposite one: a NaN percentage makes every hash comparison false, which
    // silently holds out 100% of traffic on a flag the server evaluates normally.
    it.each([
      ['a null id', { id: null, exclusion_percentage: 100 }],
      ['a null percentage', { id: 727, exclusion_percentage: null }],
      ['a non-numeric percentage', { id: 727, exclusion_percentage: 'ten' }],
      ['a missing percentage', { id: 727 }],
    ])('ignores a holdout with %s', async (_, holdout) => {
      const flags = holdoutFlag(100)
      flags.flags[0].filters.holdout = holdout
      mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      posthog = newPosthog()

      for (const distinctId of distinctIds.slice(0, 3)) {
        expect(['control', 'test']).toContain(await posthog.getFeatureFlag('experiment-flag', distinctId))
      }
    })

    it('buckets a group-aggregated flag by the group key, not the distinct id', async () => {
      // The server hashes holdouts with the flag-level aggregation, so a group flag holds out
      // whole groups. The ids below are chosen so that hashing the distinct id instead fails in
      // both directions: at 30%, company_6 is held out and user_1 is not, while user_5 is held
      // out and company_1 is not.
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags: {
            flags: [
              {
                id: 1,
                name: 'Group Experiment Flag',
                key: 'group-experiment-flag',
                active: true,
                filters: {
                  aggregation_group_type_index: 0,
                  groups: [{ properties: [], rollout_percentage: 100 }],
                  multivariate: {
                    variants: [
                      { key: 'control', rollout_percentage: 50 },
                      { key: 'test', rollout_percentage: 50 },
                    ],
                  },
                  holdout: { id: 727, exclusion_percentage: 30 },
                },
              },
            ],
            group_type_mapping: { '0': 'company' },
          },
        })
      )
      posthog = newPosthog()

      const evaluate = (distinctId: string, company: string): Promise<any> =>
        posthog.getFeatureFlag('group-experiment-flag', distinctId, { groups: { company } })

      // Held-out group, distinct id that is not held out on its own.
      expect(await evaluate('user_1', 'company_6')).toEqual('holdout-727')
      // Non-held-out group, distinct id that would be held out on its own.
      expect(['control', 'test']).toContain(await evaluate('user_5', 'company_1'))
      // Two people in the same group land in the same arm.
      expect(await evaluate('user_5', 'company_6')).toEqual('holdout-727')
    })

    it('buckets the same people the server does', async () => {
      // The server hashes `holdout-<distinct_id>`. Pinning the membership set guards the string
      // construction: reusing the flag rollout hash, which joins with a dot, still looks uniform
      // and deterministic while holding out different people.
      const exclusionPercentage = 20
      // Hashed independently of the SDK, so this asserts parity with the server rather than
      // with our own implementation of it.
      // Written as a parsed literal because the hex form is not exactly representable as a
      // double, which the linter rejects. Same value the SDK divides by.
      const longScale = parseInt('fffffffffffffff', 16)
      const serverHash = (prefix: string, distinctId: string): number =>
        parseInt(createHash('sha1').update(`${prefix}${distinctId}`).digest('hex').slice(0, 15), 16) / longScale

      const expected: string[] = []
      const dotJoined: string[] = []
      for (const distinctId of distinctIds) {
        if (serverHash('holdout-', distinctId) <= exclusionPercentage / 100) {
          expected.push(distinctId)
        }
        if (serverHash('holdout.', distinctId) <= exclusionPercentage / 100) {
          dotJoined.push(distinctId)
        }
      }
      // Guard the guard: if these ever coincide the test would pass with the bug present.
      expect(expected).not.toEqual(dotJoined)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: holdoutFlag(exclusionPercentage) }))
      posthog = newPosthog()

      const heldOut: string[] = []
      for (const distinctId of distinctIds) {
        if ((await posthog.getFeatureFlag('experiment-flag', distinctId)) === 'holdout-727') {
          heldOut.push(distinctId)
        }
      }

      expect(heldOut).toEqual(expected)
    })
  })

  describe('early exit', () => {
    // First group's properties match but its rollout (0%) excludes everyone; the second group
    // would otherwise match. Mirrors the server-side `OutOfRolloutBound` short-circuit.
    const earlyExitFlag = (earlyExit?: boolean): any => ({
      flags: [
        {
          id: 1,
          name: 'Early Exit Feature',
          key: 'early-exit-flag',
          active: true,
          filters: {
            early_exit: earlyExit,
            groups: [
              {
                properties: [{ key: 'region', operator: 'exact', value: ['USA'], type: 'person' }],
                rollout_percentage: 0,
              },
              {
                properties: [{ key: 'region', operator: 'exact', value: ['USA'], type: 'person' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
    })

    const newPosthog = (): PostHog =>
      new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

    it.each([
      ['enabled', true, false],
      ['not set', undefined, true],
      ['explicitly disabled', false, true],
    ])('returns correct result when early_exit is %s', async (_, earlyExit, expected) => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: earlyExitFlag(earlyExit as boolean | undefined) }))
      posthog = newPosthog()

      expect(
        await posthog.getFeatureFlag('early-exit-flag', 'some-distinct-id', {
          personProperties: { region: 'USA' },
        })
      ).toEqual(expected)

      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('early exits on a rollout-only group with no property filters', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags: {
            flags: [
              {
                id: 1,
                name: 'Early Exit Feature',
                key: 'early-exit-flag',
                active: true,
                filters: {
                  early_exit: true,
                  groups: [{ rollout_percentage: 0 }, { rollout_percentage: 100 }],
                },
              },
            ],
          },
        })
      )
      posthog = newPosthog()

      expect(await posthog.getFeatureFlag('early-exit-flag', 'some-distinct-id', {})).toEqual(false)

      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it.each(['is_set', 'is_not_set'])(
      'preserves remote fallback after an inconclusive %s condition',
      async (operator) => {
        const flags: any = {
          flags: [
            {
              id: 1,
              name: 'Early Exit Presence Feature',
              key: 'early-exit-presence-flag',
              active: true,
              filters: {
                early_exit: true,
                groups: [
                  {
                    properties: [{ key: 'plan', operator, value: '', type: 'person' }],
                    rollout_percentage: 100,
                  },
                  { properties: [], rollout_percentage: 0 },
                ],
              },
            },
          ],
        }
        mockedFetch.mockImplementation(
          apiImplementation({
            localFlags: flags,
            decideFlags: { 'early-exit-presence-flag': 'server-fallback' },
          })
        )
        posthog = newPosthog()

        expect(await posthog.getFeatureFlag('early-exit-presence-flag', 'some-distinct-id')).toEqual('server-fallback')

        expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
        expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
      }
    )

    it('does not early exit when a group fails on a property filter rather than rollout', async () => {
      // First group fails on its property (region mismatch), not rollout — so even with early_exit
      // enabled, evaluation must continue to the second group, which matches.
      const flags: any = {
        flags: [
          {
            id: 1,
            name: 'Early Exit Feature',
            key: 'early-exit-flag',
            active: true,
            filters: {
              early_exit: true,
              groups: [
                {
                  properties: [{ key: 'region', operator: 'exact', value: ['Canada'], type: 'person' }],
                  rollout_percentage: 0,
                },
                {
                  properties: [{ key: 'region', operator: 'exact', value: ['USA'], type: 'person' }],
                  rollout_percentage: 100,
                },
              ],
            },
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      posthog = newPosthog()

      expect(
        await posthog.getFeatureFlag('early-exit-flag', 'some-distinct-id', {
          personProperties: { region: 'USA' },
        })
      ).toEqual(true)

      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })
  })

  it('evaluates person properties', async () => {
    const flags = {
      flags: [
        {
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
                rollout_percentage: null,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('person-flag', 'some-distinct-id', { personProperties: { region: 'USA' } })
    ).toEqual(true)
    expect(
      await posthog.getFeatureFlag('person-flag', 'some-distinct-id', { personProperties: { region: 'Canada' } })
    ).toEqual(false)
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
  })

  it('falls back to server when bucketing_identifier is device_id and $device_id is missing', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Flag',
          key: 'device-id-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(
      apiImplementation({ localFlags: flags, decideFlags: { 'device-id-flag': 'flags-fallback-value' } })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getFeatureFlag('device-id-flag', 'some-distinct-id')).toEqual('flags-fallback-value')
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('does not fallback to server for missing $device_id when onlyEvaluateLocally is true', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Flag',
          key: 'device-id-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(
      apiImplementation({ localFlags: flags, decideFlags: { 'device-id-flag': 'flags-fallback-value' } })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getFeatureFlag('device-id-flag', 'some-distinct-id', { onlyEvaluateLocally: true })).toEqual(
      undefined
    )
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('getFeatureFlagResult falls back to server when bucketing_identifier is device_id and $device_id is missing', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Flag',
          key: 'device-id-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'device-id-flag': 'flags-fallback-value' },
        flagsPayloads: { 'device-id-flag': 'fallback-payload' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('device-id-flag', 'some-distinct-id')
    expect(result).toMatchObject({
      key: 'device-id-flag',
      enabled: true,
      variant: 'flags-fallback-value',
      payload: 'fallback-payload',
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('getFeatureFlagResult does not fallback to server for missing $device_id when onlyEvaluateLocally is true', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Flag',
          key: 'device-id-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'device-id-flag': 'flags-fallback-value' },
        flagsPayloads: { 'device-id-flag': 'fallback-payload' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('device-id-flag', 'some-distinct-id', {
      onlyEvaluateLocally: true,
    })
    expect(result).toBeUndefined()
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('getFeatureFlagPayload falls back to server when bucketing_identifier is device_id and $device_id is missing', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Flag',
          key: 'device-id-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
            payloads: { true: 'local-payload' },
          },
        },
      ],
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'device-id-flag': 'flags-fallback-value' },
        flagsPayloads: { 'device-id-flag': 'fallback-payload' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const payload = await posthog.getFeatureFlagPayload('device-id-flag', 'some-distinct-id')
    expect(payload).toEqual('fallback-payload')
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('getFeatureFlagPayload does not fallback to server for missing $device_id when onlyEvaluateLocally is true', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Flag',
          key: 'device-id-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
            payloads: { true: 'local-payload' },
          },
        },
      ],
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'device-id-flag': 'flags-fallback-value' },
        flagsPayloads: { 'device-id-flag': 'fallback-payload' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const payload = await posthog.getFeatureFlagPayload('device-id-flag', 'some-distinct-id', undefined, {
      onlyEvaluateLocally: true,
    })
    expect(payload).toBeUndefined()
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('uses $device_id for bucketing when bucketing_identifier is device_id', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Device Bucketing Flag',
          key: 'complex-flag',
          bucketing_identifier: 'device_id',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 30 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const sharedDeviceId = 'some-distinct-id_within_rollout?'

    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id_within_rollout?', {
        personProperties: { $device_id: sharedDeviceId },
      })
    ).toEqual(true)

    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id_outside_rollout?', {
        personProperties: { $device_id: sharedDeviceId },
      })
    ).toEqual(true)

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('treats null and empty bucketing_identifier as distinct_id', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Null Bucketing Identifier',
          key: 'null-bucketing-identifier-flag',
          bucketing_identifier: null,
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 50 }],
          },
        },
        {
          id: 2,
          name: 'Empty Bucketing Identifier',
          key: 'empty-bucketing-identifier-flag',
          bucketing_identifier: '',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 50 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    for (const key of ['null-bucketing-identifier-flag', 'empty-bucketing-identifier-flag']) {
      expect(await posthog.getFeatureFlag(key, 'user-2')).toBe(true)
      expect(await posthog.getFeatureFlag(key, 'user-0')).toBe(false)
    }
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('evaluates group properties', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'group-flag',
          active: true,
          filters: {
            aggregation_group_type_index: 0,
            groups: [
              {
                properties: [
                  {
                    group_type_index: 0,
                    key: 'name',
                    operator: 'exact',
                    value: ['Project Name 1'],
                    type: 'group',
                  },
                ],
                rollout_percentage: 35,
              },
            ],
          },
        },
      ],
      group_type_mapping: { '0': 'company', '1': 'project' },
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # groups not passed in, hence false
    expect(
      await posthog.getFeatureFlag('group-flag', 'some-distinct-id', {
        groupProperties: { company: { name: 'Project Name 1' } },
      })
    ).toEqual(false)
    expect(
      await posthog.getFeatureFlag('group-flag', 'some-distinct-2', {
        groupProperties: { company: { name: 'Project Name 2' } },
      })
    ).toEqual(false)

    // # this is good
    expect(
      await posthog.getFeatureFlag('group-flag', 'some-distinct-2', {
        groups: { company: 'amazon_without_rollout' },
        groupProperties: { company: { name: 'Project Name 1' } },
      })
    ).toEqual(true)

    // # rollout % not met
    expect(
      await posthog.getFeatureFlag('group-flag', 'some-distinct-2', {
        groups: { company: 'amazon' },
        groupProperties: { company: { name: 'Project Name 1' } },
      })
    ).toEqual(false)

    // # property mismatch
    expect(
      await posthog.getFeatureFlag('group-flag', 'some-distinct-2', {
        groups: { company: 'amazon_without_rollout' },
        groupProperties: { company: { name: 'Project Name 2' } },
      })
    ).toEqual(false)

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    // flags not called
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('evaluates group properties and falls back to flags when group_type_mappings not present', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'group-flag',
          active: true,
          filters: {
            aggregation_group_type_index: 0,
            groups: [
              {
                properties: [
                  {
                    group_type_index: 0,
                    key: 'name',
                    operator: 'exact',
                    value: ['Project Name 1'],
                    type: 'group',
                  },
                ],
                rollout_percentage: 35,
              },
            ],
          },
        },
      ],
      //   "group_type_mapping": {"0": "company", "1": "project"}
    }
    mockedFetch.mockImplementation(
      apiImplementation({ localFlags: flags, decideFlags: { 'group-flag': 'flags-fallback-value' } })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })
    // # group_type_mappings not present, so fallback to `/flags`
    expect(
      await posthog.getFeatureFlag('group-flag', 'some-distinct-2', {
        groupProperties: {
          company: { name: 'Project Name 1' },
        },
      })
    ).toEqual('flags-fallback-value')
  })

  it('evaluates flag with complex definition', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'complex-flag',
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
                  {
                    key: 'name',
                    operator: 'exact',
                    value: ['Aloha'],
                    type: 'person',
                  },
                ],
                rollout_percentage: undefined,
              },
              {
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: ['a@b.com', 'b@c.com'],
                    type: 'person',
                  },
                ],
                rollout_percentage: 30,
              },
              {
                properties: [
                  {
                    key: 'doesnt_matter',
                    operator: 'exact',
                    value: ['1', '2'],
                    type: 'person',
                  },
                ],
                rollout_percentage: 0,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({ localFlags: flags, decideFlags: { 'complex-flag': 'flags-fallback-value' } })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id', {
        personProperties: { region: 'USA', name: 'Aloha' },
      })
    ).toEqual(true)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # this distinctIDs hash is < rollout %
    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id_within_rollout?', {
        personProperties: { region: 'USA', email: 'a@b.com' },
      })
    ).toEqual(true)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # will fall back on `/flags`, as all properties present for second group, but that group resolves to false
    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id_outside_rollout?', {
        personProperties: { region: 'USA', email: 'a@b.com' },
      })
    ).toEqual('flags-fallback-value')
    expect(mockedFetch).toHaveBeenCalledWith(
      'http://example.com/flags/?v=4',
      expect.objectContaining({
        body: JSON.stringify({
          token: 'TEST_API_KEY',
          distinct_id: 'some-distinct-id_outside_rollout?',
          groups: {},
          person_properties: {
            region: 'USA',
            email: 'a@b.com',
          },
          group_properties: {},
          geoip_disable: true,
          flag_keys_to_evaluate: ['complex-flag'],
          evaluation_runtime: 'server',
        }),
      })
    )
    mockedFetch.mockClear()

    // # same as above
    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id', { personProperties: { doesnt_matter: '1' } })
    ).toEqual('flags-fallback-value')
    expect(mockedFetch).toHaveBeenCalledWith(
      'http://example.com/flags/?v=4',
      expect.objectContaining({
        body: JSON.stringify({
          token: 'TEST_API_KEY',
          distinct_id: 'some-distinct-id',
          groups: {},
          person_properties: { doesnt_matter: '1' },
          group_properties: {},
          geoip_disable: true,
          flag_keys_to_evaluate: ['complex-flag'],
          evaluation_runtime: 'server',
        }),
      })
    )
    mockedFetch.mockClear()

    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id', { personProperties: { region: 'USA' } })
    ).toEqual('flags-fallback-value')
    expect(mockedFetch).toHaveBeenCalledTimes(1) // TODO: Check this
    mockedFetch.mockClear()

    // # won't need to fallback when all values are present, and resolves to False
    expect(
      await posthog.getFeatureFlag('complex-flag', 'some-distinct-id_outside_rollout?', {
        personProperties: { region: 'USA', email: 'a@b.com', name: 'X', doesnt_matter: '1' },
      })
    ).toEqual(false)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('falls back to flags', async () => {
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
                properties: [{ key: 'id', value: 98, operator: undefined, type: 'cohort' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'beta-feature2',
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
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'alakazam', 'beta-feature2': 'alakazam2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature fallbacks to flags because property type is unknown
    expect(await posthog.getFeatureFlag('beta-feature', 'some-distinct-id')).toEqual('alakazam')
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    mockedFetch.mockClear()

    // # beta-feature2 fallbacks to flags because region property not given with call
    expect(await posthog.getFeatureFlag('beta-feature2', 'some-distinct-id')).toEqual('alakazam2')
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('dont fall back to flags when local evaluation is set', async () => {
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
                properties: [{ key: 'id', value: 98, operator: undefined, type: 'cohort' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'beta-feature2',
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
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'alakazam', 'beta-feature2': 'alakazam2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature should fallback to flags because property type is unknown
    // # but doesn't because only_evaluate_locally is true
    expect(await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', { onlyEvaluateLocally: true })).toEqual(
      undefined
    )
    expect(await posthog.isFeatureEnabled('beta-feature', 'some-distinct-id', { onlyEvaluateLocally: true })).toEqual(
      undefined
    )
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # beta-feature2 should fallback to flags because region property not given with call
    // # but doesn't because only_evaluate_locally is true
    expect(await posthog.getFeatureFlag('beta-feature2', 'some-distinct-id', { onlyEvaluateLocally: true })).toEqual(
      undefined
    )
    expect(await posthog.isFeatureEnabled('beta-feature2', 'some-distinct-id', { onlyEvaluateLocally: true })).toEqual(
      undefined
    )
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it("doesn't return undefined when flag is evaluated successfully", async () => {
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
                rollout_percentage: 0,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags, decideFlags: {} }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature resolves to False
    expect(await posthog.getFeatureFlag('beta-feature', 'some-distinct-id')).toEqual(false)
    expect(await posthog.isFeatureEnabled('beta-feature', 'some-distinct-id')).toEqual(false)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # beta-feature2 falls back to flags, and whatever flags returns is the value
    expect(await posthog.getFeatureFlag('beta-feature2', 'some-distinct-id')).toEqual(undefined)
    expect(await posthog.isFeatureEnabled('beta-feature2', 'some-distinct-id')).toEqual(undefined)
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('experience continuity flags are not evaluated locally', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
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
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature2 falls back to flags, which on error returns default
    expect(await posthog.getFeatureFlag('beta-feature', 'some-distinct-id')).toEqual('flags-fallback-value')
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('get all flags with fallback', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
          },
        },
        {
          id: 3,
          name: 'Beta Feature',
          key: 'beta-feature2',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'country', value: 'US' }],
                rollout_percentage: 0,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature value overridden by /flags
    expect(await posthog.getAllFlags('distinct-id')).toEqual({
      'beta-feature': 'variant-1',
      'beta-feature2': 'variant-2',
      'disabled-feature': false,
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    mockedFetch.mockClear()
  })

  it('get all payloads with fallback', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
            payloads: {
              true: 'some-payload',
            },
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
            payloads: {
              true: 'another-payload',
            },
          },
        },
        {
          id: 3,
          name: 'Beta Feature',
          key: 'beta-feature2',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'country', value: 'US' }],
                rollout_percentage: 0,
              },
            ],
            payloads: {
              true: 'payload-3',
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
        flagsPayloads: { 'beta-feature': 100, 'beta-feature2': 300 },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature value overridden by /flags
    expect((await posthog.getAllFlagsAndPayloads('distinct-id')).featureFlagPayloads).toEqual({
      'beta-feature': 100,
      'beta-feature2': 300,
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    mockedFetch.mockClear()
  })

  it('get all flags with fallback but only_locally_evaluated set', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
          },
        },
        {
          id: 3,
          name: 'Beta Feature',
          key: 'beta-feature2',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'country', value: 'US' }],
                rollout_percentage: 0,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // # beta-feature2 has no value
    expect(await posthog.getAllFlags('distinct-id', { onlyEvaluateLocally: true })).toEqual({
      'beta-feature': true,
      'disabled-feature': false,
    })
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('get all payloads with fallback but only_evaluate_locally set', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
            payloads: {
              true: 'some-payload',
            },
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
            payloads: {
              true: 'another-payload',
            },
          },
        },
        {
          id: 3,
          name: 'Beta Feature',
          key: 'beta-feature2',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'country', value: 'US' }],
                rollout_percentage: 0,
              },
            ],
            payloads: {
              true: 'payload-3',
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
        flagsPayloads: { 'beta-feature': 100, 'beta-feature2': 300 },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      (await posthog.getAllFlagsAndPayloads('distinct-id', { onlyEvaluateLocally: true })).featureFlagPayloads
    ).toEqual({
      'beta-feature': 'some-payload',
    })
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('get all flags with fallback, with no local flags', async () => {
    const flags = {
      flags: [],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id')).toEqual({
      'beta-feature': 'variant-1',
      'beta-feature2': 'variant-2',
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    mockedFetch.mockClear()
  })

  it('get all payloads with fallback, with no local payloads', async () => {
    const flags = {
      flags: [],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
        flagsPayloads: { 'beta-feature': 100, 'beta-feature2': 300 },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect((await posthog.getAllFlagsAndPayloads('distinct-id')).featureFlagPayloads).toEqual({
      'beta-feature': 100,
      'beta-feature2': 300,
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    mockedFetch.mockClear()
  })

  it('get all flags with no fallback', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id')).toEqual({ 'beta-feature': true, 'disabled-feature': false })
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('get all payloads with no fallback', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
            payloads: {
              true: 'new',
            },
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
            payloads: {
              true: 'some-payload',
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect((await posthog.getAllFlagsAndPayloads('distinct-id')).featureFlagPayloads).toEqual({ 'beta-feature': 'new' })
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('computes inactive flags locally as well', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 0,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'beta-feature': 'variant-1', 'beta-feature2': 'variant-2' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id')).toEqual({ 'beta-feature': true, 'disabled-feature': false })
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    //   # Now, after a poll interval, flag 1 is inactive, and flag 2 rollout is set to 100%.
    const flags2 = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: false,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Beta Feature',
          key: 'disabled-feature',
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
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags2 }))

    // # force reload to simulate poll interval
    await posthog.reloadFeatureFlags()

    expect(await posthog.getAllFlags('distinct-id')).toEqual({ 'beta-feature': false, 'disabled-feature': true })
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('computes complex cohorts locally', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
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
                  { key: 'id', value: 98, type: 'cohort' },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
      cohorts: {
        '98': {
          type: 'OR',
          values: [
            { key: 'id', value: 1, type: 'cohort' },
            {
              key: 'nation',
              operator: 'exact',
              value: ['UK'],
              type: 'person',
            },
          ],
        },
        '1': {
          type: 'AND',
          values: [{ key: 'other', operator: 'exact', value: ['thing'], type: 'person' }],
        },
      },
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: {},
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', { personProperties: { region: 'UK' } })
    ).toEqual(false)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # even though 'other' property is not present, the cohort should still match since it's an OR condition
    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
        personProperties: { region: 'USA', nation: 'UK' },
      })
    ).toEqual(true)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # even though 'other' property is not present, the cohort should still match since it's an OR condition
    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
        personProperties: { region: 'USA', other: 'thing' },
      })
    ).toEqual(true)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('computes complex cohorts with negation locally', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'beta-feature',
          active: true,
          rollout_percentage: 100,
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
                  { key: 'id', value: 98, type: 'cohort' },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
      cohorts: {
        '98': {
          type: 'OR',
          values: [
            { key: 'id', value: 1, type: 'cohort' },
            {
              key: 'nation',
              operator: 'exact',
              value: ['UK'],
              type: 'person',
            },
          ],
        },
        '1': {
          type: 'AND',
          values: [{ key: 'other', operator: 'exact', value: ['thing'], type: 'person', negation: true }],
        },
      },
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: {},
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', { personProperties: { region: 'UK' } })
    ).toEqual(false)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # even though 'other' property is not present, the cohort should still match since it's an OR condition
    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
        personProperties: { region: 'USA', nation: 'UK' },
      })
    ).toEqual(true)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)

    // # since 'other' is negated, we return False. Since 'nation' is not present, we can't tell whether the flag should be true or false, so go to flags
    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
        personProperties: { region: 'USA', other: 'thing' },
      })
    ).toEqual(undefined)
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)

    mockedFetch.mockClear()

    expect(
      await posthog.getFeatureFlag('beta-feature', 'some-distinct-id', {
        personProperties: { region: 'USA', other: 'thing2' },
      })
    ).toEqual(true)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it("computes 'not in' cohort conditions locally (negated cohort membership)", async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Exclude Team',
          key: 'exclude-team',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [{ key: 'id', value: 98, type: 'cohort', operator: 'not_in' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Include Team',
          key: 'include-team',
          active: true,
          rollout_percentage: 100,
          filters: {
            groups: [
              {
                properties: [{ key: 'id', value: 98, type: 'cohort', operator: 'in' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
      cohorts: {
        '98': {
          type: 'OR',
          values: [{ key: 'email', operator: 'regex', value: '.*@example\\.com$', type: 'person' }],
        },
      },
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: {},
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // In the cohort + `not_in` => excluded => OFF. (Pre-fix this incorrectly returned `true`.)
    expect(
      await posthog.getFeatureFlag('exclude-team', 'some-distinct-id', {
        personProperties: { email: 'team@example.com' },
      })
    ).toEqual(false)
    // Not in the cohort + `not_in` => ON.
    expect(
      await posthog.getFeatureFlag('exclude-team', 'some-distinct-id', {
        personProperties: { email: 'outsider@example.org' },
      })
    ).toEqual(true)

    // `in` keeps working: in the cohort => ON, not in the cohort => OFF.
    expect(
      await posthog.getFeatureFlag('include-team', 'some-distinct-id', {
        personProperties: { email: 'team@example.com' },
      })
    ).toEqual(true)
    expect(
      await posthog.getFeatureFlag('include-team', 'some-distinct-id', {
        personProperties: { email: 'outsider@example.org' },
      })
    ).toEqual(false)

    // All evaluated locally; the /flags (decide) API must not be consulted.
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it.each([
    { groupType: 'AND', operator: 'not_in', negation: false, cohortId: 2, memberMatches: false },
    { groupType: 'OR', operator: 'not_in', negation: false, cohortId: 2, memberMatches: false },
    { groupType: 'AND', operator: 'not_in', negation: true, cohortId: 2, memberMatches: true },
    { groupType: 'OR', operator: 'not_in', negation: true, cohortId: 2, memberMatches: true },
    { groupType: 'AND', operator: 'not_in', negation: false, cohortId: 1, memberMatches: true },
    { groupType: 'AND', operator: 'in', negation: false, cohortId: 2, memberMatches: true },
    { groupType: 'AND', operator: undefined, negation: false, cohortId: 2, memberMatches: true },
  ])(
    'matches nested cohort $operator in $groupType with negation=$negation referencing cohort $cohortId',
    async ({ groupType, operator, negation, cohortId, memberMatches }) => {
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags: {
            flags: [
              {
                id: 1,
                key: 'nested-cohort',
                active: true,
                filters: { groups: [{ properties: [{ key: 'id', value: 98, type: 'cohort' }] }] },
              },
            ],
            cohorts: {
              '98': {
                type: groupType,
                values: [{ key: 'id', value: cohortId, type: 'cohort', operator, negation }],
              },
              '1': { type: 'AND', values: [{ key: 'id', value: 2, type: 'cohort', operator: 'not_in' }] },
              '2': { type: 'AND', values: [{ key: 'plan', value: 'pro', type: 'person', operator: 'exact' }] },
            },
          },
        })
      )
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      for (const [plan, expected] of [
        ['pro', memberMatches],
        ['free', !memberMatches],
      ] as const) {
        expect(
          await posthog.getFeatureFlag('nested-cohort', 'some-distinct-id', {
            personProperties: { plan },
            onlyEvaluateLocally: true,
          })
        ).toBe(expected)
      }
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
    }
  )

  it.each([
    { missingDefinition: true, negation: false },
    { missingDefinition: true, negation: true },
    { missingDefinition: false, negation: false },
    { missingDefinition: false, negation: true },
  ])(
    'keeps nested not_in unresolved with missingDefinition=$missingDefinition and negation=$negation',
    async ({ missingDefinition, negation }) => {
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags: {
            flags: [
              {
                id: 1,
                key: 'nested-cohort',
                active: true,
                filters: { groups: [{ properties: [{ key: 'id', value: 98, type: 'cohort' }] }] },
              },
            ],
            cohorts: {
              '98': {
                type: 'AND',
                values: [{ key: 'id', value: 1, type: 'cohort', operator: 'not_in', negation }],
              },
              ...(missingDefinition
                ? {}
                : { '1': { type: 'AND', values: [{ key: 'plan', value: 'pro', type: 'person', operator: 'exact' }] } }),
            },
          },
          decideFlags: { 'nested-cohort': 'server-fallback' },
        })
      )
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      expect(
        await posthog.getFeatureFlag('nested-cohort', 'some-distinct-id', { onlyEvaluateLocally: true })
      ).toBeUndefined()
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      expect(await posthog.getFeatureFlag('nested-cohort', 'some-distinct-id')).toBe('server-fallback')
      expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    }
  )

  it('gets feature flag with variant overrides', async () => {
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
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: 'test@posthog.com',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'second-variant',
              },
              {
                rollout_percentage: 50,
                variant: 'first-variant',
              },
            ],
            multivariate: {
              variants: [
                {
                  key: 'first-variant',
                  name: 'First Variant',
                  rollout_percentage: 50,
                },
                {
                  key: 'second-variant',
                  name: 'Second Variant',
                  rollout_percentage: 25,
                },
                {
                  key: 'third-variant',
                  name: 'Third Variant',
                  rollout_percentage: 25,
                },
              ],
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('beta-feature', 'test_id', { personProperties: { email: 'test@posthog.com' } })
    ).toEqual('second-variant')
    expect(await posthog.getFeatureFlag('beta-feature', 'example_id')).toEqual('first-variant')

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    // flags not called
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('gets feature flag with clashing variant overrides', async () => {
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
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: 'test@posthog.com',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'second-variant',
              },
              // # since second-variant comes first in the list, it will be the one that gets picked
              {
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: 'test@posthog.com',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'first-variant',
              },
              {
                rollout_percentage: 50,
                variant: 'first-variant',
              },
            ],
            multivariate: {
              variants: [
                {
                  key: 'first-variant',
                  name: 'First Variant',
                  rollout_percentage: 50,
                },
                {
                  key: 'second-variant',
                  name: 'Second Variant',
                  rollout_percentage: 25,
                },
                {
                  key: 'third-variant',
                  name: 'Third Variant',
                  rollout_percentage: 25,
                },
              ],
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('beta-feature', 'test_id', { personProperties: { email: 'test@posthog.com' } })
    ).toEqual('second-variant')
    expect(
      await posthog.getFeatureFlag('beta-feature', 'example_id', { personProperties: { email: 'test@posthog.com' } })
    ).toEqual('second-variant')
    expect(await posthog.getFeatureFlag('beta-feature', 'example_id')).toEqual('first-variant')

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    // flags not called
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('gets feature flag with invalid variant overrides', async () => {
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
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: 'test@posthog.com',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'second???',
              },
              {
                rollout_percentage: 50,
                variant: 'first???',
              },
            ],
            multivariate: {
              variants: [
                {
                  key: 'first-variant',
                  name: 'First Variant',
                  rollout_percentage: 50,
                },
                {
                  key: 'second-variant',
                  name: 'Second Variant',
                  rollout_percentage: 25,
                },
                {
                  key: 'third-variant',
                  name: 'Third Variant',
                  rollout_percentage: 25,
                },
              ],
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('beta-feature', 'test_id', { personProperties: { email: 'test@posthog.com' } })
    ).toEqual('third-variant')
    expect(await posthog.getFeatureFlag('beta-feature', 'example_id')).toEqual('second-variant')

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    // flags not called
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('evaluates conditions in user defined order', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Test Feature',
          key: 'test-feature',
          active: true,
          filters: {
            groups: [
              {
                rollout_percentage: 100,
              },
              {
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: 'override@example.com',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'override-variant',
              },
            ],
            multivariate: {
              variants: [
                {
                  key: 'default-variant',
                  name: 'Default Variant',
                  rollout_percentage: 100,
                },
                {
                  key: 'override-variant',
                  name: 'Override Variant',
                  rollout_percentage: 0,
                },
              ],
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // Even though the person has the email that would trigger the override variant,
    // they should get the result from the first matching condition (which matches everyone)
    const result = await posthog.getFeatureFlag('test-feature', 'test_id', {
      personProperties: { email: 'override@example.com' },
    })

    expect('default-variant').toEqual(result)
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('get feature flag payload based on boolean flag', async () => {
    const flags = {
      flags: [
        {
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
                rollout_percentage: null,
              },
            ],
            payloads: {
              true: {
                log: 'all',
              },
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlagPayload('person-flag', 'some-distinct-id', true, {
        personProperties: { region: 'USA' },
      })
    ).toEqual({
      log: 'all',
    })
    expect(
      await posthog.getFeatureFlagPayload('person-flag', 'some-distinct-id', undefined, {
        personProperties: { region: 'USA' },
      })
    ).toEqual({
      log: 'all',
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    // flags not called
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('get feature flag payload on a multivariate', async () => {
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
                properties: [
                  {
                    key: 'email',
                    operator: 'exact',
                    value: 'test@posthog.com',
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'second-variant',
              },
              {
                rollout_percentage: 50,
                variant: 'first-variant',
              },
            ],
            multivariate: {
              variants: [
                {
                  key: 'first-variant',
                  name: 'First Variant',
                  rollout_percentage: 50,
                },
                {
                  key: 'second-variant',
                  name: 'Second Variant',
                  rollout_percentage: 25,
                },
                {
                  key: 'third-variant',
                  name: 'Third Variant',
                  rollout_percentage: 25,
                },
              ],
            },
            payloads: {
              'second-variant': 2500,
            },
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlagPayload('beta-feature', 'test_id', 'second-variant', {
        personProperties: { email: 'test@posthog.com' },
      })
    ).toEqual(2500)

    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    // flags not called
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  describe('isLocalEvaluationReady', () => {
    it('returns false when featureFlagsPoller is undefined', () => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })
      expect(posthog.isLocalEvaluationReady()).toBe(false)
    })

    it('returns false when featureFlagsPoller has not loaded successfully', () => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })
      expect(posthog.isLocalEvaluationReady()).toBe(false)
    })

    it('returns false when featureFlagsPoller has no flags', async () => {
      const flags = { flags: [] }
      mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })
      await posthog.reloadFeatureFlags()
      expect(posthog.isLocalEvaluationReady()).toBe(false)
    })

    it('returns true when featureFlagsPoller has loaded flags successfully', async () => {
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
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })
      await posthog.reloadFeatureFlags()
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })
  })

  describe('waitForLocalEvaluationReady', () => {
    it('returns true when local evaluation is ready', async () => {
      const flags = {
        flags: [
          {
            id: 1,
            name: 'Beta Feature',
            key: 'beta-feature',
            active: true,
            filters: {
              groups: [{ properties: [], rollout_percentage: 100 }],
            },
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      expect(await posthog.waitForLocalEvaluationReady()).toBe(true)
    })

    it('returns false when local evaluation endpoint returns empty flags', async () => {
      const flags = { flags: [] }
      mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })
      expect(await posthog.waitForLocalEvaluationReady()).toBe(false)
    })

    it('returns false when local evaluation is not enabled', async () => {
      const flags = { flags: [] }
      mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: undefined,
        ...posthogImmediateResolveOptions,
      })
      expect(await posthog.waitForLocalEvaluationReady()).toBe(false)
    })
  })

  it('emits localEvaluationFlagsLoaded event when flags are loaded', async () => {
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
        {
          id: 2,
          name: 'Alpha Feature',
          key: 'alpha-feature',
          active: true,
          filters: {
            groups: [
              {
                properties: [],
                rollout_percentage: 50,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const eventHandler = vi.fn()
    posthog.on('localEvaluationFlagsLoaded', eventHandler)

    // Wait for initial load
    await waitForPromises()

    expect(eventHandler).toHaveBeenCalledWith(2) // Should be called with number of flags loaded
  })

  it('does not emit localEvaluationFlagsLoaded event when loading fails', async () => {
    mockedFetch.mockImplementation(() => {
      throw new Error('Failed to load flags')
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const eventHandler = vi.fn()
    posthog.on('localEvaluationFlagsLoaded', eventHandler)

    // Wait for initial load
    await waitForPromises()

    expect(eventHandler).not.toHaveBeenCalled()
  })

  it('emits localEvaluationFlagsLoaded event on reload', async () => {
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

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const eventHandler = vi.fn()
    posthog.on('localEvaluationFlagsLoaded', eventHandler)

    // Wait for initial load
    await waitForPromises()
    eventHandler.mockClear() // Clear initial call

    // Reload flags
    await posthog.reloadFeatureFlags()

    expect(eventHandler).toHaveBeenCalledWith(1) // Should be called with number of flags loaded
  })

  it('should fallback to API when flag has multiple conditions and one contains static cohort', async () => {
    // When a flag has multiple conditions and one condition contains a static cohort
    // (cohort not available for local evaluation), the entire flag evaluation should
    // fallback to the API, regardless of whether other conditions could match locally.
    //
    // Customer scenario: Flag has:
    // - Condition 1: Static cohort check (would return "set-1" on server)
    // - Condition 2: Simple property check (could match locally and return "set-8")
    //
    // Expected: Should fallback to API and return "set-1"

    const flags = {
      flags: [
        {
          id: 1,
          name: 'Multi-condition Flag',
          key: 'default-pinned-mini-apps',
          active: true,
          filters: {
            groups: [
              {
                // First condition: Contains a static cohort (cohort 999 is NOT in the cohorts map)
                // This should cause the entire flag to fallback to API
                properties: [{ key: 'id', value: 999, type: 'cohort' }],
                rollout_percentage: 100,
                variant: 'set-1',
              },
              {
                // Second condition: Simple property check
                properties: [
                  {
                    key: '$geoip_country_code',
                    operator: 'exact',
                    value: ['DE'],
                    type: 'person',
                  },
                ],
                rollout_percentage: 100,
                variant: 'set-8',
              },
            ],
            multivariate: {
              variants: [
                { key: 'set-1', rollout_percentage: 50 },
                { key: 'set-8', rollout_percentage: 50 },
              ],
            },
          },
        },
      ],
      // Note: cohorts map does NOT contain cohort 999, making it a "static cohort"
      // that requires server-side database lookup
      cohorts: {},
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        // The /flags API returns 'set-1' because the user is in the static cohort
        decideFlags: { 'default-pinned-mini-apps': 'set-1' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlag('default-pinned-mini-apps', 'test-distinct-id', {
      personProperties: {
        $geoip_country_code: 'DE',
      },
    })

    // Should return the correct variant from the API
    expect(result).toEqual('set-1')

    // Should call the /flags API because of the static cohort in first condition
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  describe('person_metadata filters', () => {
    // A cohort can filter on Person metadata > First seen. /flags reads that value from the persons
    // table and ignores a `created_at` person property, so local evaluation must not match it
    // against the person properties the caller passes.
    const firstSeenFilter = {
      key: 'created_at',
      type: 'person_metadata',
      operator: 'is_date_after',
      value: '2025-01-01',
    }

    const flagTargeting = (properties: Record<string, any>[], cohorts: Record<string, any> = {}) => ({
      flags: [
        {
          id: 1,
          name: 'First seen flag',
          key: 'first-seen-flag',
          active: true,
          filters: { groups: [{ properties, rollout_percentage: 100 }] },
        },
      ],
      cohorts,
    })

    const createClient = (localFlags: any): PostHog => {
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags,
          // the person was created in 2020, so the server's answer is false
          decideFlags: { 'first-seen-flag': false },
        })
      )
      return new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })
    }

    it.each([
      [
        'in a cohort',
        flagTargeting([{ key: 'id', value: 7, type: 'cohort' }], { '7': { type: 'AND', values: [firstSeenFilter] } }),
      ],
      ['in a flag condition', flagTargeting([firstSeenFilter])],
      ['with an unknown type in a flag condition', flagTargeting([{ ...firstSeenFilter, type: 'future_type' }])],
    ])('falls back to /flags instead of matching a created_at person property (%s)', async (_, localFlags) => {
      posthog = createClient(localFlags)

      const result = await posthog.getFeatureFlag('first-seen-flag', 'test-distinct-id', {
        personProperties: { created_at: '2026-06-01' },
      })

      expect(result).toBe(false)
      expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    })

    it('does not evaluate the flag locally when only local evaluation is allowed', async () => {
      posthog = createClient(
        flagTargeting([{ key: 'id', value: 7, type: 'cohort' }], { '7': { type: 'AND', values: [firstSeenFilter] } })
      )

      const result = await posthog.getFeatureFlag('first-seen-flag', 'test-distinct-id', {
        personProperties: { created_at: '2026-06-01' },
        onlyEvaluateLocally: true,
      })

      expect(result).toBeUndefined()
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
    })

    it.each([['person'], [undefined], [null], ['']])('still matches %p filters locally', async (type) => {
      posthog = createClient(
        flagTargeting([{ key: 'created_at', type, operator: 'is_date_after', value: '2025-01-01' }])
      )

      const result = await posthog.getFeatureFlag('first-seen-flag', 'test-distinct-id', {
        personProperties: { created_at: '2026-06-01' },
      })

      expect(result).toBe(true)
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
    })

    it('still matches group filters locally', async () => {
      const localFlags: any = flagTargeting([
        { key: 'plan', type: 'group', group_type_index: 0, operator: 'exact', value: 'paid' },
      ])
      localFlags.flags[0].filters.aggregation_group_type_index = 0
      localFlags.group_type_mapping = { '0': 'company' }
      posthog = createClient(localFlags)

      const result = await posthog.getFeatureFlag('first-seen-flag', 'test-distinct-id', {
        groups: { company: 'acme' },
        groupProperties: { company: { plan: 'paid' } },
      })

      expect(result).toBe(true)
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
    })

    describe('in an earlier condition', () => {
      const firstSeenCohort = { key: 'id', value: 7, type: 'cohort' }
      const cohorts = { '7': { type: 'AND', values: [firstSeenFilter] } }
      const multivariate = {
        variants: [
          { key: 'new-user', rollout_percentage: 50 },
          { key: 'existing-user', rollout_percentage: 50 },
        ],
      }
      const flag = (key: string, filters: Record<string, any>): Record<string, any> => ({
        id: 1,
        name: key,
        key,
        active: true,
        filters,
      })
      const catchAll = (variant?: string): Record<string, any> => ({ properties: [], rollout_percentage: 100, variant })
      const definitions = {
        'another variant': [
          flag('target', {
            groups: [
              { properties: [firstSeenCohort], rollout_percentage: 100, variant: 'new-user' },
              catchAll('existing-user'),
            ],
            multivariate,
          }),
        ],
        'an early exit': [
          flag('target', {
            early_exit: true,
            groups: [{ properties: [firstSeenCohort], rollout_percentage: 0 }, catchAll()],
          }),
        ],
        'a dependency': [
          flag('dependency', { groups: [{ properties: [firstSeenFilter], rollout_percentage: 100 }] }),
          flag('target', {
            groups: [
              {
                properties: [
                  {
                    key: 'dependency',
                    type: 'flag',
                    operator: 'flag_evaluates_to',
                    value: true,
                    dependency_chain: ['dependency'],
                  },
                ],
                rollout_percentage: 100,
                variant: 'new-user',
              },
              catchAll('existing-user'),
            ],
            multivariate,
          }),
        ],
      }
      const createTargetClient = (
        flags: Record<string, any>[],
        target: string | boolean,
        localCohorts: Record<string, any> = cohorts
      ): PostHog => {
        mockedFetch.mockImplementation(
          apiImplementation({ localFlags: { flags, cohorts: localCohorts }, decideFlags: { target } })
        )
        return new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          ...posthogImmediateResolveOptions,
        })
      }

      it.each(
        (['another variant', 'an early exit', 'a dependency'] as const).flatMap((name) => [
          [name, { created_at: '2026-06-01' }] as const,
          [name, {}] as const,
        ])
      )('lets a later condition decide the flag: %s, %o', async (name, personProperties) => {
        // An inconclusive condition doesn't trigger early exit, so the catch-all decides there too.
        const expected = name === 'an early exit' ? true : 'existing-user'
        posthog = createTargetClient(definitions[name], 'from-server')

        const result = await posthog.getFeatureFlag('target', 'test-distinct-id', { personProperties })

        expect(result).toBe(expected)
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      })

      it.each([
        ['before', [{ key: 'plan', type: 'person', operator: 'exact', value: 'paid' }, firstSeenFilter]],
        ['after', [firstSeenFilter, { key: 'plan', type: 'person', operator: 'exact', value: 'paid' }]],
      ])('lets a later condition decide with a missing property %s the filter', async (_, properties) => {
        const [target] = definitions['another variant']
        const [, existingUser] = target.filters.groups
        posthog = createTargetClient(
          [
            flag('target', {
              groups: [{ properties, rollout_percentage: 100, variant: 'new-user' }, existingUser],
              multivariate,
            }),
          ],
          'from-server'
        )

        expect(await posthog.getFeatureFlag('target', 'test-distinct-id')).toBe('existing-user')
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      })

      it('stays local when the later condition chooses the same value', async () => {
        posthog = createTargetClient(
          [flag('target', { groups: [{ properties: [firstSeenFilter], rollout_percentage: 100 }, catchAll()] })],
          false
        )

        expect(await posthog.getFeatureFlag('target', 'test-distinct-id')).toBe(true)
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      })

      it.each([
        ['OR', 'in', 'paid', 'new-user'],
        ['OR', 'not_in', 'paid', 'existing-user'],
        ['AND', 'in', 'free', 'existing-user'],
        ['AND', 'not_in', 'free', 'new-user'],
      ])('stays local when another filter decides the %s cohort (%s)', async (type, operator, value, expected) => {
        const planFilter = { key: 'plan', type: 'person', operator: 'exact', value }
        const [target] = definitions['another variant']
        const [newUser, existingUser] = target.filters.groups
        posthog = createTargetClient(
          [
            flag('target', {
              groups: [{ ...newUser, properties: [{ ...firstSeenCohort, operator }] }, existingUser],
              multivariate,
            }),
          ],
          'from-server',
          { '7': { type, values: [firstSeenFilter, planFilter] } }
        )

        const result = await posthog.getFeatureFlag('target', 'test-distinct-id', {
          personProperties: { plan: 'paid' },
        })

        expect(result).toBe(expected)
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      })
    })

    const locations: [string, any][] = [
      [
        'in a cohort',
        flagTargeting([{ key: 'id', value: 7, type: 'cohort' }], { '7': { type: 'AND', values: [firstSeenFilter] } }),
      ],
      ['in a flag condition', flagTargeting([firstSeenFilter])],
      [
        'in a not_in cohort',
        flagTargeting([{ key: 'id', value: 7, type: 'cohort', operator: 'not_in' }], {
          '7': { type: 'AND', values: [firstSeenFilter] },
        }),
      ],
      [
        'negated in a cohort',
        flagTargeting([{ key: 'id', value: 7, type: 'cohort' }], {
          '7': { type: 'AND', values: [{ ...firstSeenFilter, negation: true }] },
        }),
      ],
    ]

    it.each(locations)('is unsupported_definition in evaluateFlags without created_at (%s)', async (_, localFlags) => {
      posthog = createClient(localFlags)

      const snapshot = await posthog.evaluateFlags('test-distinct-id', { onlyEvaluateLocally: true })

      expect(snapshot.getFlag('first-seen-flag', { sendFeatureFlagEvents: false })).toBeUndefined()
      expect(snapshot.unresolvedFlags).toEqual({ 'first-seen-flag': 'unsupported_definition' })
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
    })

    it.each(locations)('is warned about when definitions load (%s)', async (_, localFlags) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        posthog = createClient(localFlags)
        await posthog.reloadFeatureFlags()

        const warnings = warnSpy.mock.calls.map((call) => call.join(' '))
        expect(
          warnings.some((w) => w.includes('reason: unsupported_definition') && w.includes('first-seen-flag'))
        ).toBe(true)
      } finally {
        warnSpy.mockRestore()
      }
    })
  })

  it('should fallback to API when getFeatureFlagPayload evaluates flag with static cohort (no matchValue)', async () => {
    // When getFeatureFlagPayload is called WITHOUT a matchValue, it evaluates the flag.
    // If the flag has static cohorts, evaluation throws RequiresServerEvaluation.

    const flags = {
      flags: [
        {
          id: 1,
          name: 'Multi-condition Flag',
          key: 'default-pinned-mini-apps',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'id', value: 999, type: 'cohort' }],
                rollout_percentage: 100,
                variant: 'set-1',
              },
            ],
            multivariate: {
              variants: [{ key: 'set-1', rollout_percentage: 100 }],
            },
            payloads: {
              'set-1': 'local-payload',
            },
          },
        },
      ],
      cohorts: {}, // cohort 999 not present = static cohort
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
        decideFlags: { 'default-pinned-mini-apps': 'set-1' },
        flagsPayloads: { 'default-pinned-mini-apps': 'api-payload' },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // Call WITHOUT matchValue - should evaluate the flag and throw RequiresServerEvaluation
    const result = await posthog.getFeatureFlagPayload('default-pinned-mini-apps', 'test-distinct-id', undefined, {
      personProperties: {},
    })

    // Should return payload from API
    expect(result).toEqual('api-payload')
    // Should have called the /flags API
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('should return local payload when getFeatureFlagPayload called with matchValue', async () => {
    // When getFeatureFlagPayload is called WITH a matchValue, it should:
    // 1. Skip flag evaluation
    // 2. Look up the payload locally
    // 3. Return it without calling the API

    const flags = {
      flags: [
        {
          id: 1,
          name: 'Flag with payload',
          key: 'test-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'id', value: 999, type: 'cohort' }],
                rollout_percentage: 100,
                variant: 'variant-a',
              },
            ],
            multivariate: {
              variants: [{ key: 'variant-a', rollout_percentage: 100 }],
            },
            payloads: {
              'variant-a': 'local-payload-a',
            },
          },
        },
      ],
      cohorts: {},
    }

    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: flags,
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // Call WITH matchValue - should use it to look up local payload
    const result = await posthog.getFeatureFlagPayload('test-flag', 'test-distinct-id', 'variant-a')

    // Should return local payload
    expect(result).toEqual('local-payload-a')
    // Should NOT have called the /flags API (only /decide for initial load)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('treats an omitted is_not_set property as inconclusive locally', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Anonymous only',
          key: 'only-anon',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'email', operator: 'is_not_set', value: '', type: 'person' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
      cohorts: {},
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('only-anon', 'some-distinct-id', {
        personProperties: {},
        onlyEvaluateLocally: true,
      })
    ).toBeUndefined()
    expect(
      await posthog.getFeatureFlag('only-anon', 'some-distinct-id', {
        personProperties: { email: 'a@b.com' },
        onlyEvaluateLocally: true,
      })
    ).toEqual(false)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('returns false for an inactive flag even when continuity is enabled', async () => {
    // Inactive must short-circuit before the continuity check — otherwise a disabled flag with
    // `ensure_experience_continuity: true` falls through to InconclusiveMatchError and resolves
    // to undefined instead of the correct `false`.
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Off Continuity',
          key: 'off-continuity',
          active: false,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
      cohorts: {},
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getFeatureFlag('off-continuity', 'some-distinct-id')).toEqual(false)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('returns undefined when a cohort references a flag dependency we cannot evaluate', async () => {
    // Cohort property groups can contain flag-type properties. When the flag prop carries no
    // `dependency_chain` (or the dependency is otherwise unresolvable), the evaluator throws
    // InconclusiveMatchError rather than silently granting cohort membership, and the flag
    // resolves to undefined.
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Cohort flag dep',
          key: 'cohort-flag-dep',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'id', value: 1, type: 'cohort' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
      cohorts: {
        '1': {
          type: 'AND',
          values: [
            { key: 'plan', value: 'pro', operator: 'exact', type: 'person' },
            { key: 'other-flag', value: true, type: 'flag' },
          ],
        },
      },
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('cohort-flag-dep', 'some-distinct-id', {
        personProperties: { plan: 'pro' },
        onlyEvaluateLocally: true,
      })
    ).toBeUndefined()
  })

  it('resolves a cohort referencing a flag dependency locally when dependency_chain is present', async () => {
    // When the cohort's flag property carries a valid `dependency_chain`, the cohort path now
    // evaluates it via `evaluateFlagDependency` instead of marking the group inconclusive. The
    // dependent flag must be active and locally evaluable; its result feeds the cohort match.
    const flags = {
      flags: [
        {
          id: 2,
          name: 'Other flag',
          key: 'other-flag',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'subscription', value: 'paid', operator: 'exact', type: 'person' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 1,
          name: 'Cohort flag dep',
          key: 'cohort-flag-dep',
          active: true,
          filters: {
            groups: [
              {
                properties: [{ key: 'id', value: 1, type: 'cohort' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
      cohorts: {
        '1': {
          type: 'AND',
          values: [
            { key: 'plan', value: 'pro', operator: 'exact', type: 'person' },
            { key: 'other-flag', value: true, type: 'flag', dependency_chain: ['other-flag'] },
          ],
        },
      },
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(
      await posthog.getFeatureFlag('cohort-flag-dep', 'some-distinct-id', {
        personProperties: { plan: 'pro', subscription: 'paid' },
        onlyEvaluateLocally: true,
      })
    ).toBe(true)

    expect(
      await posthog.getFeatureFlag('cohort-flag-dep', 'some-distinct-id', {
        personProperties: { plan: 'pro', subscription: 'free' },
        onlyEvaluateLocally: true,
      })
    ).toBe(false)
  })
})

describe('evaluation runtime', () => {
  let posthog: PostHog

  const flags = {
    flags: [
      { id: 1, key: 'shared-copy', active: true, evaluation_runtime: 'all' },
      { id: 2, key: 'web-banner', active: true, evaluation_runtime: 'client' },
      { id: 3, key: 'batch-job', active: true, evaluation_runtime: 'server' },
      { id: 4, key: 'unset-flag', active: true, evaluation_runtime: null },
      { id: 5, key: 'legacy-flag', active: true },
    ],
  }

  beforeEach(async () => {
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })
    await posthog.reloadFeatureFlags()
  })

  afterEach(async () => {
    await posthog.shutdown()
  })

  it.each([
    ['shared-copy', 'all'],
    ['web-banner', 'client'],
    ['batch-job', 'server'],
    // A definition without a runtime reports the default PostHog applies.
    ['unset-flag', 'all'],
    ['legacy-flag', 'all'],
  ])('reports the runtime of %s as %s', (key, expected) => {
    expect(posthog.getFeatureFlagEvaluationRuntime(key)).toEqual(expected)
  })

  it('reports undefined for a flag it has no definition for', () => {
    expect(posthog.getFeatureFlagEvaluationRuntime('no-such-flag')).toBeUndefined()
  })

  it.each([
    ['client', ['shared-copy', 'web-banner', 'unset-flag', 'legacy-flag']],
    ['server', ['shared-copy', 'batch-job', 'unset-flag', 'legacy-flag']],
    ['all', ['shared-copy', 'web-banner', 'batch-job', 'unset-flag', 'legacy-flag']],
  ] as const)('lists the keys the %s runtime can evaluate', (runtime, expected) => {
    expect(posthog.getFeatureFlagKeysByEvaluationRuntime(runtime)).toEqual(expected)
  })

  it('reports nothing when local evaluation is not configured', async () => {
    const remoteOnly = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    expect(remoteOnly.getFeatureFlagEvaluationRuntime('web-banner')).toBeUndefined()
    expect(remoteOnly.getFeatureFlagKeysByEvaluationRuntime('client')).toEqual([])

    await remoteOnly.shutdown()
  })
})

describe('local evaluation with evaluation contexts', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    await posthog.shutdown()
  })

  const flags = {
    flags: [
      {
        id: 1,
        name: 'Untagged Feature',
        key: 'untagged-flag',
        active: true,
        evaluation_contexts: [],
        filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
      },
      {
        id: 2,
        name: 'Backend Feature',
        key: 'backend-flag',
        active: true,
        evaluation_contexts: ['backend', 'api'],
        filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
      },
      {
        id: 3,
        name: 'Frontend Feature',
        key: 'frontend-flag',
        active: true,
        evaluation_contexts: ['frontend'],
        filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
      },
    ],
  }

  it('keeps untagged and matching flags, drops non-matching flags', async () => {
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationContexts: ['backend'],
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id', { onlyEvaluateLocally: true })).toEqual({
      'untagged-flag': true,
      'backend-flag': true,
    })
    expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
  })

  it('evaluates every flag when no evaluation contexts are set', async () => {
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id', { onlyEvaluateLocally: true })).toEqual({
      'untagged-flag': true,
      'backend-flag': true,
      'frontend-flag': true,
    })
  })

  it('supports the deprecated evaluationEnvironments option', async () => {
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationEnvironments: ['frontend'],
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id', { onlyEvaluateLocally: true })).toEqual({
      'untagged-flag': true,
      'frontend-flag': true,
    })
  })

  it('reads the legacy evaluation_tags field from older servers', async () => {
    // Servers older than the field rename report contexts under `evaluation_tags`.
    const legacyFlags = {
      flags: [
        {
          id: 1,
          name: 'Untagged Feature',
          key: 'untagged-flag',
          active: true,
          evaluation_tags: [],
          filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
        },
        {
          id: 2,
          name: 'Backend Feature',
          key: 'backend-flag',
          active: true,
          evaluation_tags: ['backend', 'api'],
          filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
        },
        {
          id: 3,
          name: 'Frontend Feature',
          key: 'frontend-flag',
          active: true,
          evaluation_tags: ['frontend'],
          filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: legacyFlags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationContexts: ['backend'],
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getAllFlags('distinct-id', { onlyEvaluateLocally: true })).toEqual({
      'untagged-flag': true,
      'backend-flag': true,
    })
  })

  // A kept flag can depend on one dropped by context filtering. The remote evaluator pre-seeds
  // filtered-out flags as false, so a dependency must resolve to a definite value here too rather
  // than throw "Missing flag dependency" (which would strand the flag at undefined in strict mode).
  const dependencyFlags = {
    flags: [
      {
        id: 1,
        name: 'Frontend Feature',
        key: 'frontend-flag',
        active: true,
        evaluation_contexts: ['frontend'],
        filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
      },
      {
        id: 2,
        name: 'Depends on frontend flag being false',
        key: 'depends-expects-false',
        active: true,
        evaluation_contexts: ['backend'],
        filters: {
          groups: [
            {
              properties: [{ key: 'frontend-flag', value: false, type: 'flag', dependency_chain: ['frontend-flag'] }],
              rollout_percentage: 100,
            },
          ],
        },
      },
      {
        id: 3,
        name: 'Depends on frontend flag being true',
        key: 'depends-expects-true',
        active: true,
        evaluation_contexts: ['backend'],
        filters: {
          groups: [
            {
              properties: [{ key: 'frontend-flag', value: true, type: 'flag', dependency_chain: ['frontend-flag'] }],
              rollout_percentage: 100,
            },
          ],
        },
      },
    ],
  }

  it('treats a context-filtered dependency as false in strict local evaluation', async () => {
    mockedFetch.mockImplementation(apiImplementation({ localFlags: dependencyFlags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationContexts: ['backend'],
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    // frontend-flag is dropped, so its dependents resolve against a seeded `false` value.
    expect(await posthog.getFeatureFlag('depends-expects-false', 'distinct-id', { onlyEvaluateLocally: true })).toBe(
      true
    )
    expect(await posthog.getFeatureFlag('depends-expects-true', 'distinct-id', { onlyEvaluateLocally: true })).toBe(
      false
    )
  })

  it('still throws for a dependency that was never in the definitions payload', async () => {
    const flagsMissingDep = {
      flags: [
        {
          id: 1,
          name: 'Depends on an absent flag',
          key: 'depends-on-missing',
          active: true,
          evaluation_contexts: ['backend'],
          filters: {
            groups: [
              {
                properties: [{ key: 'never-sent', value: true, type: 'flag', dependency_chain: ['never-sent'] }],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flagsMissingDep }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationContexts: ['backend'],
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    // A genuinely absent dependency stays inconclusive, so the flag resolves to undefined.
    expect(
      await posthog.getFeatureFlag('depends-on-missing', 'distinct-id', { onlyEvaluateLocally: true })
    ).toBeUndefined()
  })
})

describe('getFeatureFlag', () => {
  it('should capture $feature_flag_called when called, but not add all cached flags', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'complex-flag',
          active: true,
          filters: {
            groups: [
              {
                variant: null,
                properties: [{ key: 'region', type: 'person', value: 'USA', operator: 'exact' }],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          name: 'Gamma Feature',
          key: 'simple-flag',
          active: true,
          filters: {
            groups: [
              {
                variant: null,
                properties: [],
                rollout_percentage: 100,
              },
            ],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })
    try {
      const captured = new Promise<any>((resolve) => posthog.on('capture', resolve))

      expect(
        await posthog.getFeatureFlag('complex-flag', 'some-distinct-id', {
          personProperties: {
            region: 'USA',
          } as unknown as Record<string, string>,
        })
      ).toEqual(true)

      const capturedMessage = await captured

      expect(capturedMessage).toMatchObject({
        distinct_id: 'some-distinct-id',
        event: '$feature_flag_called',
        properties: {
          '$feature/complex-flag': true,
          $feature_flag: 'complex-flag',
          $feature_flag_response: true,
          locally_evaluated: true,
        },
      })

      expect(capturedMessage.properties).not.toHaveProperty('$active_feature_flags')
      expect(capturedMessage.properties).not.toHaveProperty('$feature/simple-flag')
    } finally {
      await posthog.shutdown()
    }
  })

  it('should include $feature_flag_id and $feature_flag_reason for locally evaluated flags', async () => {
    const flags = {
      flags: [
        {
          id: 42,
          name: 'Test Feature',
          key: 'test-flag',
          active: true,
          filters: {
            groups: [{ rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    await posthog.getFeatureFlag('test-flag', 'some-distinct-id')
    await waitForPromises()

    expect(capturedMessage).toMatchObject({
      event: '$feature_flag_called',
      properties: {
        $feature_flag: 'test-flag',
        $feature_flag_response: true,
        $feature_flag_id: 42,
        $feature_flag_reason: 'Evaluated locally',
        locally_evaluated: true,
      },
    })

    await posthog.shutdown()
  })
})

describe('match properties', () => {
  vi.useFakeTimers()

  it('with operator exact', () => {
    const property_a = { key: 'key', value: 'value' }

    expect(matchProperty(property_a, { key: 'value' })).toBe(true)

    expect(matchProperty(property_a, { key: 'value2' })).toBe(false)
    expect(matchProperty(property_a, { key: '' })).toBe(false)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)

    const property_b = { key: 'key', value: 'value', operator: 'exact' }

    expect(matchProperty(property_b, { key: 'value' })).toBe(true)
    expect(matchProperty(property_b, { key: 'value2' })).toBe(false)

    const property_c = { key: 'key', value: ['value1', 'value2', 'value3'], operator: 'exact' }
    expect(matchProperty(property_c, { key: 'value1' })).toBe(true)
    expect(matchProperty(property_c, { key: 'value2' })).toBe(true)
    expect(matchProperty(property_c, { key: 'value3' })).toBe(true)

    expect(matchProperty(property_c, { key: 'value4' })).toBe(false)

    expect(() => matchProperty(property_c, { key2: 'value' })).toThrow(InconclusiveMatchError)
  })

  it('with operator is_not', () => {
    const property_a = { key: 'key', value: 'value', operator: 'is_not' }

    expect(matchProperty(property_a, { key: 'value' })).toBe(false)
    expect(matchProperty(property_a, { key: 'value2' })).toBe(true)
    expect(matchProperty(property_a, { key: '' })).toBe(true)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)

    const property_c = { key: 'key', value: ['value1', 'value2', 'value3'], operator: 'is_not' }
    expect(matchProperty(property_c, { key: 'value1' })).toBe(false)
    expect(matchProperty(property_c, { key: 'value2' })).toBe(false)
    expect(matchProperty(property_c, { key: 'value3' })).toBe(false)

    expect(matchProperty(property_c, { key: 'value4' })).toBe(true)
    expect(matchProperty(property_c, { key: 'value5' })).toBe(true)
    expect(matchProperty(property_c, { key: '' })).toBe(true)
    expect(() => matchProperty(property_c, { key: undefined })).toThrow(InconclusiveMatchError)

    expect(() => matchProperty(property_c, { key2: 'value' })).toThrow(InconclusiveMatchError)
  })

  it('with operator is_set', () => {
    const property_a = { key: 'key', value: 'is_set', operator: 'is_set' }

    expect(matchProperty(property_a, { key: 'value' })).toBe(true)
    expect(matchProperty(property_a, { key: 'value2' })).toBe(true)
    expect(matchProperty(property_a, { key: '' })).toBe(true)
    // # `is_set` is about key presence — an explicitly-set undefined value still counts.
    expect(matchProperty(property_a, { key: undefined })).toBe(true)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)
  })

  it('with operator icontains', () => {
    const property_a = { key: 'key', value: 'vaLuE', operator: 'icontains' }

    expect(matchProperty(property_a, { key: 'value' })).toBe(true)
    expect(matchProperty(property_a, { key: 'value2' })).toBe(true)
    expect(matchProperty(property_a, { key: 'vaLue3' })).toBe(true)
    expect(matchProperty(property_a, { key: '343tfvalUe5' })).toBe(true)

    expect(matchProperty(property_a, { key: '' })).toBe(false)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_a, { key: 1234 })).toBe(false)
    expect(matchProperty(property_a, { key: '1234' })).toBe(false)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)

    const property_b = { key: 'key', value: '3', operator: 'icontains' }

    expect(matchProperty(property_b, { key: '3' })).toBe(true)
    expect(matchProperty(property_b, { key: 323 })).toBe(true)
    expect(matchProperty(property_b, { key: 'val3' })).toBe(true)

    expect(matchProperty(property_b, { key: 'three' })).toBe(false)
  })

  it('with operator starts_with', () => {
    const property_a = { key: 'key', value: 'Val', operator: 'starts_with' }

    expect(matchProperty(property_a, { key: 'value' })).toBe(true)
    expect(matchProperty(property_a, { key: 'VALUE' })).toBe(true)
    expect(matchProperty(property_a, { key: 'vaLue4' })).toBe(true)

    expect(matchProperty(property_a, { key: 'prevalue' })).toBe(false)
    expect(matchProperty(property_a, { key: 'Alakazam' })).toBe(false)
    expect(matchProperty(property_a, { key: 123 })).toBe(false)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)

    const property_b = { key: 'key', value: '3', operator: 'starts_with' }

    expect(matchProperty(property_b, { key: '3' })).toBe(true)
    expect(matchProperty(property_b, { key: 323 })).toBe(true)

    expect(matchProperty(property_b, { key: 123 })).toBe(false)
    expect(matchProperty(property_b, { key: 'val3' })).toBe(false)

    const property_c = { key: 'key', value: 'Val', operator: 'not_starts_with' }

    expect(matchProperty(property_c, { key: 'value' })).toBe(false)
    expect(matchProperty(property_c, { key: 'VALUE' })).toBe(false)

    expect(matchProperty(property_c, { key: 'prevalue' })).toBe(true)
    expect(matchProperty(property_c, { key: 'Alakazam' })).toBe(true)

    expect(() => matchProperty(property_c, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_c, {})).toThrow(InconclusiveMatchError)

    expect(matchProperty(property_a, { key: null })).toBe(false)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_c, { key: null })).toBe(true)
    expect(() => matchProperty(property_c, { key: undefined })).toThrow(InconclusiveMatchError)
  })

  it('with operator ends_with', () => {
    const property_a = { key: 'key', value: 'lUe', operator: 'ends_with' }

    expect(matchProperty(property_a, { key: 'value' })).toBe(true)
    expect(matchProperty(property_a, { key: 'VALUE' })).toBe(true)
    expect(matchProperty(property_a, { key: '343tfvalue' })).toBe(true)

    expect(matchProperty(property_a, { key: 'value2' })).toBe(false)
    expect(matchProperty(property_a, { key: 'Alakazam' })).toBe(false)
    expect(matchProperty(property_a, { key: 123 })).toBe(false)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)

    const property_b = { key: 'key', value: '3', operator: 'ends_with' }

    expect(matchProperty(property_b, { key: '3' })).toBe(true)
    expect(matchProperty(property_b, { key: 323 })).toBe(true)
    expect(matchProperty(property_b, { key: 13 })).toBe(true)

    expect(matchProperty(property_b, { key: 321 })).toBe(false)
    expect(matchProperty(property_b, { key: '3val' })).toBe(false)

    const property_c = { key: 'key', value: 'lUe', operator: 'not_ends_with' }

    expect(matchProperty(property_c, { key: 'value' })).toBe(false)
    expect(matchProperty(property_c, { key: 'VALUE' })).toBe(false)

    expect(matchProperty(property_c, { key: 'value2' })).toBe(true)
    expect(matchProperty(property_c, { key: 'Alakazam' })).toBe(true)

    expect(() => matchProperty(property_c, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_c, {})).toThrow(InconclusiveMatchError)

    expect(matchProperty(property_a, { key: null })).toBe(false)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_c, { key: null })).toBe(true)
    expect(() => matchProperty(property_c, { key: undefined })).toThrow(InconclusiveMatchError)
  })

  it('with operator regex', () => {
    const property_a = { key: 'key', value: '\\.com$', operator: 'regex' }

    expect(matchProperty(property_a, { key: 'value.com' })).toBe(true)
    expect(matchProperty(property_a, { key: 'value2.com' })).toBe(true)

    expect(matchProperty(property_a, { key: 'valuecom' })).toBe(false)
    expect(matchProperty(property_a, { key: 'valuecom' })).toBe(false)
    expect(matchProperty(property_a, { key: '.com343tfvalue5' })).toBe(false)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_a, { key: '' })).toBe(false)

    expect(() => matchProperty(property_a, { key2: 'value' })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, {})).toThrow(InconclusiveMatchError)

    const property_b = { key: 'key', value: '3', operator: 'regex' }

    expect(matchProperty(property_b, { key: '3' })).toBe(true)
    expect(matchProperty(property_b, { key: 323 })).toBe(true)
    expect(matchProperty(property_b, { key: 'val3' })).toBe(true)

    expect(matchProperty(property_b, { key: 'three' })).toBe(false)

    // # invalid regex
    const property_c = { key: 'key', value: '?*', operator: 'regex' }
    expect(matchProperty(property_c, { key: 'value.com' })).toBe(false)
    expect(matchProperty(property_c, { key: 'value2' })).toBe(false)

    // # non string value
    const property_d = { key: 'key', value: 4, operator: 'regex' }
    expect(matchProperty(property_d, { key: '4' })).toBe(true)
    expect(matchProperty(property_d, { key: 4 })).toBe(true)

    expect(matchProperty(property_d, { key: 'value' })).toBe(false)

    // # non string value - not_regex
    const property_e = { key: 'key', value: 4, operator: 'not_regex' }
    expect(matchProperty(property_e, { key: '4' })).toBe(false)
    expect(matchProperty(property_e, { key: 4 })).toBe(false)

    expect(matchProperty(property_e, { key: 'value' })).toBe(true)
  })

  it('with math operators', () => {
    const property_a = { key: 'key', value: 1, operator: 'gt' }

    expect(matchProperty(property_a, { key: 2 })).toBe(true)
    expect(matchProperty(property_a, { key: 3 })).toBe(true)

    expect(matchProperty(property_a, { key: 0 })).toBe(false)
    expect(matchProperty(property_a, { key: -1 })).toBe(false)
    // # now we handle type mismatches so this should be true
    expect(matchProperty(property_a, { key: '23' })).toBe(true)

    const property_b = { key: 'key', value: 1, operator: 'lt' }
    expect(matchProperty(property_b, { key: 0 })).toBe(true)
    expect(matchProperty(property_b, { key: -1 })).toBe(true)
    expect(matchProperty(property_b, { key: -3 })).toBe(true)

    expect(matchProperty(property_b, { key: '3' })).toBe(false)
    expect(matchProperty(property_b, { key: '1' })).toBe(false)
    expect(matchProperty(property_b, { key: 1 })).toBe(false)

    const property_c = { key: 'key', value: 1, operator: 'gte' }
    expect(matchProperty(property_c, { key: 2 })).toBe(true)
    expect(matchProperty(property_c, { key: 1 })).toBe(true)

    expect(matchProperty(property_c, { key: 0 })).toBe(false)
    expect(matchProperty(property_c, { key: -1 })).toBe(false)
    expect(matchProperty(property_c, { key: -3 })).toBe(false)
    // # now we handle type mismatches so this should be true
    expect(matchProperty(property_c, { key: '3' })).toBe(true)

    const property_d = { key: 'key', value: '43', operator: 'lte' }
    expect(matchProperty(property_d, { key: '43' })).toBe(true)
    expect(matchProperty(property_d, { key: '42' })).toBe(true)

    expect(matchProperty(property_d, { key: '44' })).toBe(false)
    expect(matchProperty(property_d, { key: 44 })).toBe(false)
    expect(matchProperty(property_d, { key: 42 })).toBe(true)

    const property_e = { key: 'key', value: '30', operator: 'lt' }
    expect(matchProperty(property_e, { key: '29' })).toBe(true)

    // # When both sides parse as numbers, comparison is numeric regardless of override type.
    expect(matchProperty(property_e, { key: '100' })).toBe(false)
    expect(matchProperty(property_e, { key: 100 })).toBe(false)

    const property_f = { key: 'key', value: '123aloha', operator: 'gt' }
    expect(matchProperty(property_f, { key: '123' })).toBe(false)
    expect(matchProperty(property_f, { key: 122 })).toBe(false)

    // # `parseFloat('123aloha') === 123`, so 129 > 123 numerically.
    expect(matchProperty(property_f, { key: 129 })).toBe(true)
  })

  it('with date operators', () => {
    // is date before
    const property_a = { key: 'key', value: '2022-05-01', operator: 'is_date_before' }
    expect(matchProperty(property_a, { key: '2022-03-01' })).toBe(true)
    expect(matchProperty(property_a, { key: '2022-04-30' })).toBe(true)
    expect(matchProperty(property_a, { key: new Date(2022, 3, 30) })).toBe(true)
    expect(matchProperty(property_a, { key: new Date(2022, 3, 30, 1, 2, 3) })).toBe(true)
    expect(matchProperty(property_a, { key: new Date('2022-04-30T00:00:00+02:00') })).toBe(true) // europe/madrid
    expect(matchProperty(property_a, { key: new Date('2022-04-30') })).toBe(true)
    expect(matchProperty(property_a, { key: '2022-05-30' })).toBe(false)

    // is date after
    const property_b = { key: 'key', value: '2022-05-01', operator: 'is_date_after' }
    expect(matchProperty(property_b, { key: '2022-05-02' })).toBe(true)
    expect(matchProperty(property_b, { key: '2022-05-30' })).toBe(true)
    expect(matchProperty(property_b, { key: new Date(2022, 4, 30) })).toBe(true)
    expect(matchProperty(property_b, { key: new Date('2022-05-30') })).toBe(true)
    expect(matchProperty(property_b, { key: '2022-04-30' })).toBe(false)

    // can't be an invalid number or invalid string
    expect(() => matchProperty(property_a, { key: parseInt('62802180000012345') })).toThrow(InconclusiveMatchError)
    expect(() => matchProperty(property_a, { key: 'abcdef' })).toThrow(InconclusiveMatchError)
    // invalid flag property
    const property_c = { key: 'key', value: 'abcd123', operator: 'is_date_before' }
    expect(() => matchProperty(property_c, { key: '2022-05-30' })).toThrow(InconclusiveMatchError)

    // Timezone
    const property_d = { key: 'key', value: '2022-04-05 12:34:12 +01:00', operator: 'is_date_before' }
    expect(matchProperty(property_d, { key: '2022-05-30' })).toBe(false)

    expect(matchProperty(property_d, { key: '2022-03-30' })).toBe(true)
    expect(matchProperty(property_d, { key: '2022-04-05 12:34:11+01:00' })).toBe(true)
    expect(matchProperty(property_d, { key: '2022-04-05 11:34:11 +00:00' })).toBe(true)
    expect(matchProperty(property_d, { key: '2022-04-05 11:34:13 +00:00' })).toBe(false)
  })

  it.each([
    ['is_date_before', '-6h', '2022-03-01', true],
    ['is_date_before', '-6h', '2022-04-30', true],
    // :TRICKY: MonthIndex is 0 indexed, so 3 is actually the 4th month, April.
    ['is_date_before', '-6h', new Date(Date.UTC(2022, 3, 30, 1, 2, 3)), true],
    // false because date comparison, instead of datetime, so reduces to same date
    ['is_date_before', '-6h', new Date('2022-04-30T01:02:03+02:00'), true], // europe/madrid
    ['is_date_before', '-6h', new Date('2022-04-30T20:02:03+02:00'), false], // europe/madrid
    ['is_date_before', '-6h', new Date('2022-04-30T19:59:03+02:00'), true], // europe/madrid
    ['is_date_before', '-6h', new Date('2022-04-30'), true],
    ['is_date_before', '-6h', '2022-05-30', false],
    // is date after
    ['is_date_after', '1h', '2022-05-02', true],
    ['is_date_after', '1h', '2022-05-30', true],
    ['is_date_after', '1h', new Date(2022, 4, 30), true],
    ['is_date_after', '1h', new Date('2022-05-30'), true],
    ['is_date_after', '1h', '2022-04-30', false],
    // # Try all possible relative dates
    ['is_date_before', '1h', '2022-05-01 00:00:00 GMT', false],
    ['is_date_before', '1h', '2022-04-30 22:00:00 GMT', true],
    ['is_date_before', '-1d', '2022-04-29 23:59:00 GMT', true],
    ['is_date_before', '-1d', '2022-04-30 00:00:01 GMT', false],
    ['is_date_before', '1w', '2022-04-23 00:00:00 GMT', true],
    ['is_date_before', '1w', '2022-04-24 00:00:00 GMT', false],
    ['is_date_before', '1w', '2022-04-24 00:00:01 GMT', false],
    ['is_date_before', '1m', '2022-03-01 00:00:00 GMT', true],
    ['is_date_before', '1m', '2022-04-01 00:00:00 GMT', false],
    ['is_date_before', '1m', '2022-04-05 00:00:01 GMT', false],

    ['is_date_before', '-1y', '2021-04-28 00:00:00 GMT', true],
    ['is_date_before', '-1y', '2021-05-01 00:00:01 GMT', false],

    ['is_date_after', '122h', '2022-05-01 00:00:00 GMT', true],
    ['is_date_after', '122h', '2022-04-23 01:00:00 GMT', false],

    ['is_date_after', '2d', '2022-05-01 00:00:00 GMT', true],
    ['is_date_after', '2d', '2022-04-29 00:00:01 GMT', true],
    ['is_date_after', '2d', '2022-04-29 00:00:00 GMT', false],

    ['is_date_after', '02w', '2022-05-01 00:00:00 GMT', true],
    ['is_date_after', '02w', '2022-04-16 00:00:00 GMT', false],

    ['is_date_after', '-1m', '2022-04-01 00:00:01 GMT', true],
    ['is_date_after', '-1m', '2022-04-01 00:00:00 GMT', false],

    ['is_date_after', '1y', '2022-05-01 00:00:00 GMT', true],
    ['is_date_after', '1y', '2021-05-01 00:00:01 GMT', true],
    ['is_date_after', '1y', '2021-05-01 00:00:00 GMT', false],
    ['is_date_after', '1y', '2021-04-30 00:00:00 GMT', false],
    ['is_date_after', '1y', '2021-03-01 12:13:00 GMT', false],
  ])('with relative date operators: %s, %s, %s', (operator, value, date, expectation) => {
    vi.setSystemTime(new Date('2022-05-01'))
    expect(matchProperty({ key: 'key', value, operator }, { key: date })).toBe(expectation)

    return
  })

  it('with relative date operators handles invalid keys', () => {
    vi.setSystemTime(new Date('2022-05-01'))

    // # can't be an invalid string
    expect(() => matchProperty({ key: 'key', value: '1d', operator: 'is_date_before' }, { key: 'abcdef' })).toThrow(
      InconclusiveMatchError
    )
    // however js understands numbers as date offsets from utc epoch
    expect(() => matchProperty({ key: 'key', value: '1d', operator: 'is_date_before' }, { key: 1 })).not.toThrow(
      InconclusiveMatchError
    )
  })

  it('null or undefined property value', () => {
    const property_a = { key: 'key', value: 'null', operator: 'is_not' }
    expect(matchProperty(property_a, { key: null })).toBe(false)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_a, { key: 'null' })).toBe(false)
    expect(matchProperty(property_a, { key: 'nul' })).toBe(true)

    const property_b = { key: 'key', value: 'null', operator: 'is_set' }
    // # `is_set` is about key presence, not value — a key explicitly set to null/undefined still counts.
    expect(matchProperty(property_b, { key: null })).toBe(true)
    expect(matchProperty(property_b, { key: undefined })).toBe(true)
    expect(matchProperty(property_b, { key: 'null' })).toBe(true)

    const property_c = { key: 'key', value: 'undefined', operator: 'icontains' }
    expect(matchProperty(property_c, { key: null })).toBe(false)
    expect(() => matchProperty(property_c, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_c, { key: 'lol' })).toBe(false)

    const property_d = { key: 'key', value: 'undefined', operator: 'regex' }
    expect(matchProperty(property_d, { key: null })).toBe(false)
    expect(() => matchProperty(property_d, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_e = { key: 'key', value: 1, operator: 'gt' }
    expect(matchProperty(property_e, { key: null })).toBe(false)
    expect(() => matchProperty(property_e, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_f = { key: 'key', value: 1, operator: 'lt' }
    expect(matchProperty(property_f, { key: null })).toBe(false)
    expect(() => matchProperty(property_f, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_g = { key: 'key', value: 'xyz', operator: 'gte' }
    expect(matchProperty(property_g, { key: null })).toBe(false)
    expect(() => matchProperty(property_g, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_h = { key: 'key', value: 'Oo', operator: 'lte' }
    expect(matchProperty(property_h, { key: null })).toBe(false)
    expect(() => matchProperty(property_h, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_h_lower = { key: 'key', value: 'oo', operator: 'lte' }
    expect(matchProperty(property_h_lower, { key: null })).toBe(false)
    expect(() => matchProperty(property_h_lower, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_i = { key: 'key', value: '2022-05-01', operator: 'is_date_before' }

    expect(matchProperty(property_i, { key: null })).toBe(false)
    expect(() => matchProperty(property_i, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_j = { key: 'key', value: '2022-05-01', operator: 'is_date_after' }
    expect(matchProperty(property_j, { key: null })).toBe(false)

    const property_k = { key: 'key', value: '2022-05-01', operator: 'is_date_before' }
    expect(matchProperty(property_k, { key: null })).toBe(false)
  })

  it('null or undefined override value', () => {
    const property_a = { key: 'key', value: 'ab', operator: 'is_not' }
    expect(matchProperty(property_a, { key: null })).toBe(true)
    expect(() => matchProperty(property_a, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_a, { key: 'null' })).toBe(true)
    expect(matchProperty(property_a, { key: 'nul' })).toBe(true)

    const property_b = { key: 'key', value: 'null', operator: 'is_set' }
    // # `is_set` is about key presence, not value — a key explicitly set to null/undefined still counts.
    expect(matchProperty(property_b, { key: null })).toBe(true)
    expect(matchProperty(property_b, { key: undefined })).toBe(true)
    expect(matchProperty(property_b, { key: 'null' })).toBe(true)

    const property_c = { key: 'key', value: 'app.posthog.com', operator: 'icontains' }
    expect(matchProperty(property_c, { key: null })).toBe(false)
    expect(() => matchProperty(property_c, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_c, { key: 'lol' })).toBe(false)
    expect(matchProperty(property_c, { key: 'https://app.posthog.com' })).toBe(true)

    const property_d = { key: 'key', value: '.+', operator: 'regex' }
    expect(matchProperty(property_d, { key: null })).toBe(true)
    expect(() => matchProperty(property_d, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_d, { key: 'i_am_a_value' })).toBe(true)

    const property_e = { key: 'key', value: 1, operator: 'gt' }
    expect(matchProperty(property_e, { key: null })).toBe(false)
    expect(() => matchProperty(property_e, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_e, { key: 1 })).toBe(false)
    expect(matchProperty(property_e, { key: 2 })).toBe(true)

    const property_f = { key: 'key', value: 1, operator: 'lt' }
    expect(matchProperty(property_f, { key: null })).toBe(false)
    expect(() => matchProperty(property_f, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_f, { key: 0 })).toBe(true)

    const property_g = { key: 'key', value: 'xyz', operator: 'gte' }
    expect(matchProperty(property_g, { key: null })).toBe(false)
    expect(() => matchProperty(property_g, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_g, { key: 'xyz' })).toBe(true)

    const property_h = { key: 'key', value: 'Oo', operator: 'lte' }
    expect(matchProperty(property_h, { key: null })).toBe(false)
    expect(() => matchProperty(property_h, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_h, { key: 'Oo' })).toBe(true)

    const property_h_lower = { key: 'key', value: 'oo', operator: 'lte' }
    expect(matchProperty(property_h_lower, { key: null })).toBe(false)
    expect(() => matchProperty(property_h_lower, { key: undefined })).toThrow(InconclusiveMatchError)
    expect(matchProperty(property_h_lower, { key: 'oo' })).toBe(true)

    const property_i = { key: 'key', value: '2022-05-01', operator: 'is_date_before' }
    expect(matchProperty(property_i, { key: null })).toBe(false)
    expect(() => matchProperty(property_i, { key: undefined })).toThrow(InconclusiveMatchError)

    const property_j = { key: 'key', value: '2022-05-01', operator: 'is_date_after' }
    expect(matchProperty(property_j, { key: null })).toBe(false)

    const property_k = { key: 'key', value: '2022-05-01', operator: 'is_date_before' }
    expect(matchProperty(property_k, { key: null })).toBe(false)
  })

  it('with invalid operator', () => {
    const property_a = { key: 'key', value: '2022-05-01', operator: 'is_unknown' }

    expect(() => matchProperty(property_a, { key: 'random' })).toThrow(
      new InconclusiveMatchError('Unknown operator: is_unknown')
    )
  })

  describe('numeric comparison edge cases', () => {
    // Pre-fix, `parseFloat` was wrapped in a try/catch (it returns NaN rather than throwing)
    // and a string override fell into `compare(overrideValue, String(value), operator)` —
    // a lexicographic comparison. These cases lock in the numeric-when-numeric behavior.
    it.each([
      // string override vs numeric value — must compare numerically, not lexicographically.
      { op: 'gt', value: 9, override: '10', expected: true },
      { op: 'gt', value: 100, override: '90', expected: false },
      { op: 'gte', value: 10, override: '10', expected: true },
      { op: 'lt', value: 9, override: '10', expected: false },
      { op: 'lte', value: 10, override: '10', expected: true },
      // number override vs string value
      { op: 'gt', value: '9', override: 10, expected: true },
      { op: 'lt', value: '10', override: 9, expected: true },
      // number-on-number sanity
      { op: 'gt', value: 5, override: 6, expected: true },
      { op: 'lt', value: 5, override: 6, expected: false },
    ])('$op $value vs $override -> $expected', ({ op, value, override, expected }) => {
      expect(matchProperty({ key: 'k', value, operator: op }, { k: override })).toBe(expected)
    })

    it('falls back to lexicographic comparison when neither side is numeric', () => {
      expect(matchProperty({ key: 'k', value: 'b', operator: 'gt' }, { k: 'c' })).toBe(true)
      expect(matchProperty({ key: 'k', value: 'b', operator: 'lt' }, { k: 'a' })).toBe(true)
    })

    it('does not leak NaN comparisons when value is a non-numeric string', () => {
      // Pre-fix: `parseFloat('abc') = NaN`, `NaN != null` was true, comparisons silently returned
      // false. Now we fall back to lexicographic comparison so the result is meaningful.
      expect(matchProperty({ key: 'k', value: 'abc', operator: 'gt' }, { k: 'abd' })).toBe(true)
      expect(matchProperty({ key: 'k', value: 'abc', operator: 'lt' }, { k: 'abb' })).toBe(true)
    })
  })

  describe('presence operators', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['false', false],
      ['zero', 0],
      ['empty string', ''],
      ['empty array', []],
      ['empty object', {}],
    ])('treats present %s as set', (_, value) => {
      expect(matchProperty({ key: 'key', value: '', operator: 'is_set' }, { key: value })).toBe(true)
      expect(matchProperty({ key: 'key', value: '', operator: 'is_not_set' }, { key: value })).toBe(false)
    })

    it.each(['is_set', 'is_not_set'])('%s is inconclusive when the property is omitted', (operator) => {
      expect(() => matchProperty({ key: 'key', value: '', operator }, {})).toThrow(InconclusiveMatchError)
    })

    it('still throws InconclusiveMatchError when key is absent for other operators', () => {
      expect(() => matchProperty({ key: 'key', value: 'x', operator: 'exact' }, {})).toThrow(InconclusiveMatchError)
    })
  })
})

describe('semver parsing', () => {
  it('parses basic semver strings', () => {
    expect(parseSemver('1.2.3')).toEqual([1, 2, 3])
    expect(parseSemver('0.0.0')).toEqual([0, 0, 0])
    expect(parseSemver('10.20.30')).toEqual([10, 20, 30])
  })

  it('strips v prefix', () => {
    expect(parseSemver('v1.2.3')).toEqual([1, 2, 3])
    expect(parseSemver('V1.2.3')).toEqual([1, 2, 3])
  })

  it('strips leading and trailing whitespace', () => {
    expect(parseSemver('  1.2.3  ')).toEqual([1, 2, 3])
    expect(parseSemver('\t1.2.3\n')).toEqual([1, 2, 3])
  })

  it('strips pre-release and build metadata', () => {
    expect(parseSemver('1.2.3-alpha')).toEqual([1, 2, 3])
    expect(parseSemver('1.2.3-alpha.1')).toEqual([1, 2, 3])
    expect(parseSemver('1.2.3+build')).toEqual([1, 2, 3])
    expect(parseSemver('1.2.3-alpha+build')).toEqual([1, 2, 3])
    expect(parseSemver('1.2.3-rc.1+build.123')).toEqual([1, 2, 3])
  })

  it('defaults missing components to 0', () => {
    expect(parseSemver('1.2')).toEqual([1, 2, 0])
    expect(parseSemver('1')).toEqual([1, 0, 0])
  })

  it('ignores extra components beyond third', () => {
    expect(parseSemver('1.2.3.4')).toEqual([1, 2, 3])
    expect(parseSemver('1.2.3.4.5.6')).toEqual([1, 2, 3])
  })

  it('rejects leading zeros per semver 2.0.0 §2', () => {
    expect(() => parseSemver('01.02.03')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('1.07.3')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('001.2.3')).toThrow(InconclusiveMatchError)
    // Literal "0" components remain valid.
    expect(parseSemver('0.1.0')).toEqual([0, 1, 0])
    expect(parseSemver('1.0.0')).toEqual([1, 0, 0])
    expect(parseSemver('0.0.0')).toEqual([0, 0, 0])
  })

  it('throws on invalid input', () => {
    expect(() => parseSemver('')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('.1.2')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('abc')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('a.b.c')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('1.2.three')).toThrow(InconclusiveMatchError)
  })

  it('throws on malformed version with trailing non-numeric characters', () => {
    // parseInt('3alpha', 10) returns 3, but we should reject this
    expect(() => parseSemver('1.2.3alpha')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('1.2alpha.3')).toThrow(InconclusiveMatchError)
    expect(() => parseSemver('1alpha.2.3')).toThrow(InconclusiveMatchError)
  })
})

describe('semver operators', () => {
  describe('semver_eq', () => {
    it('matches equal versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '1.2.3' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '0.0.0', operator: 'semver_eq' }, { version: '0.0.0' })).toBe(true)
    })

    it('matches with v prefix', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: 'v1.2.3' })).toBe(true)
      expect(matchProperty({ key: 'version', value: 'v1.2.3', operator: 'semver_eq' }, { version: '1.2.3' })).toBe(true)
    })

    it('matches with pre-release stripped', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '1.2.3-alpha' })).toBe(
        true
      )
      expect(matchProperty({ key: 'version', value: '1.2.3-alpha', operator: 'semver_eq' }, { version: '1.2.3' })).toBe(
        true
      )
    })

    it('matches partial versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2', operator: 'semver_eq' }, { version: '1.2.0' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1', operator: 'semver_eq' }, { version: '1.0.0' })).toBe(true)
    })

    it('does not match different versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '1.2.4' })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '1.3.3' })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '2.2.3' })).toBe(false)
    })
  })

  describe('semver_neq', () => {
    it('matches different versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_neq' }, { version: '1.2.4' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_neq' }, { version: '2.0.0' })).toBe(true)
    })

    it('does not match equal versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_neq' }, { version: '1.2.3' })).toBe(
        false
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_neq' }, { version: 'v1.2.3' })).toBe(
        false
      )
    })
  })

  describe('semver_gt', () => {
    it('matches greater versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: '1.2.4' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: '1.3.0' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: '2.0.0' })).toBe(true)
    })

    it('does not match equal or lesser versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: '1.2.3' })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: '1.2.2' })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: '0.9.9' })).toBe(false)
    })
  })

  describe('semver_gte', () => {
    it('matches greater or equal versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gte' }, { version: '1.2.3' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gte' }, { version: '1.2.4' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gte' }, { version: '2.0.0' })).toBe(true)
    })

    it('does not match lesser versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gte' }, { version: '1.2.2' })).toBe(
        false
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gte' }, { version: '0.9.9' })).toBe(
        false
      )
    })
  })

  describe('semver_lt', () => {
    it('matches lesser versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lt' }, { version: '1.2.2' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lt' }, { version: '1.1.9' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lt' }, { version: '0.9.9' })).toBe(true)
    })

    it('does not match equal or greater versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lt' }, { version: '1.2.3' })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lt' }, { version: '1.2.4' })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lt' }, { version: '2.0.0' })).toBe(false)
    })
  })

  describe('semver_lte', () => {
    it('matches lesser or equal versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lte' }, { version: '1.2.3' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lte' }, { version: '1.2.2' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lte' }, { version: '0.9.9' })).toBe(true)
    })

    it('does not match greater versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lte' }, { version: '1.2.4' })).toBe(
        false
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_lte' }, { version: '2.0.0' })).toBe(
        false
      )
    })
  })

  describe('semver_tilde', () => {
    // ~1.2.3 means >=1.2.3 and <1.3.0
    it('matches versions in tilde range', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: '1.2.3' })).toBe(
        true
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: '1.2.4' })).toBe(
        true
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: '1.2.99' })).toBe(
        true
      )
    })

    it('does not match versions outside tilde range', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: '1.2.2' })).toBe(
        false
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: '1.3.0' })).toBe(
        false
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: '2.0.0' })).toBe(
        false
      )
    })

    it('handles edge cases at boundaries', () => {
      // Lower bound is inclusive
      expect(matchProperty({ key: 'version', value: '1.0.0', operator: 'semver_tilde' }, { version: '1.0.0' })).toBe(
        true
      )
      // Upper bound is exclusive
      expect(matchProperty({ key: 'version', value: '1.0.0', operator: 'semver_tilde' }, { version: '1.1.0' })).toBe(
        false
      )
    })
  })

  describe('semver_caret', () => {
    // ^1.2.3 means >=1.2.3 <2.0.0 (major > 0)
    describe('when major > 0', () => {
      it('matches versions in caret range', () => {
        expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '1.2.3' })).toBe(
          true
        )
        expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '1.2.4' })).toBe(
          true
        )
        expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '1.9.9' })).toBe(
          true
        )
        expect(
          matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '1.99.99' })
        ).toBe(true)
      })

      it('does not match versions outside caret range', () => {
        expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '1.2.2' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '2.0.0' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: '0.9.9' })).toBe(
          false
        )
      })
    })

    // ^0.2.3 means >=0.2.3 <0.3.0 (major = 0, minor > 0)
    describe('when major = 0 and minor > 0', () => {
      it('matches versions in caret range', () => {
        expect(matchProperty({ key: 'version', value: '0.2.3', operator: 'semver_caret' }, { version: '0.2.3' })).toBe(
          true
        )
        expect(matchProperty({ key: 'version', value: '0.2.3', operator: 'semver_caret' }, { version: '0.2.4' })).toBe(
          true
        )
        expect(matchProperty({ key: 'version', value: '0.2.3', operator: 'semver_caret' }, { version: '0.2.99' })).toBe(
          true
        )
      })

      it('does not match versions outside caret range', () => {
        expect(matchProperty({ key: 'version', value: '0.2.3', operator: 'semver_caret' }, { version: '0.2.2' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '0.2.3', operator: 'semver_caret' }, { version: '0.3.0' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '0.2.3', operator: 'semver_caret' }, { version: '1.0.0' })).toBe(
          false
        )
      })
    })

    // ^0.0.3 means >=0.0.3 <0.0.4 (major = 0, minor = 0)
    describe('when major = 0 and minor = 0', () => {
      it('matches exact patch version only', () => {
        expect(matchProperty({ key: 'version', value: '0.0.3', operator: 'semver_caret' }, { version: '0.0.3' })).toBe(
          true
        )
      })

      it('does not match different patch versions', () => {
        expect(matchProperty({ key: 'version', value: '0.0.3', operator: 'semver_caret' }, { version: '0.0.2' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '0.0.3', operator: 'semver_caret' }, { version: '0.0.4' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '0.0.3', operator: 'semver_caret' }, { version: '0.1.0' })).toBe(
          false
        )
      })
    })
  })

  describe('semver_wildcard', () => {
    // 1.* means >=1.0.0 <2.0.0
    describe('major wildcard (X.*)', () => {
      it('matches versions in range', () => {
        expect(matchProperty({ key: 'version', value: '1.*', operator: 'semver_wildcard' }, { version: '1.0.0' })).toBe(
          true
        )
        expect(matchProperty({ key: 'version', value: '1.*', operator: 'semver_wildcard' }, { version: '1.5.5' })).toBe(
          true
        )
        expect(
          matchProperty({ key: 'version', value: '1.*', operator: 'semver_wildcard' }, { version: '1.99.99' })
        ).toBe(true)
      })

      it('does not match versions outside range', () => {
        expect(matchProperty({ key: 'version', value: '1.*', operator: 'semver_wildcard' }, { version: '0.9.9' })).toBe(
          false
        )
        expect(matchProperty({ key: 'version', value: '1.*', operator: 'semver_wildcard' }, { version: '2.0.0' })).toBe(
          false
        )
      })
    })

    // 1.2.* means >=1.2.0 <1.3.0
    describe('minor wildcard (X.Y.*)', () => {
      it('matches versions in range', () => {
        expect(
          matchProperty({ key: 'version', value: '1.2.*', operator: 'semver_wildcard' }, { version: '1.2.0' })
        ).toBe(true)
        expect(
          matchProperty({ key: 'version', value: '1.2.*', operator: 'semver_wildcard' }, { version: '1.2.5' })
        ).toBe(true)
        expect(
          matchProperty({ key: 'version', value: '1.2.*', operator: 'semver_wildcard' }, { version: '1.2.99' })
        ).toBe(true)
      })

      it('does not match versions outside range', () => {
        expect(
          matchProperty({ key: 'version', value: '1.2.*', operator: 'semver_wildcard' }, { version: '1.1.9' })
        ).toBe(false)
        expect(
          matchProperty({ key: 'version', value: '1.2.*', operator: 'semver_wildcard' }, { version: '1.3.0' })
        ).toBe(false)
      })
    })
  })

  describe('error handling', () => {
    it('throws InconclusiveMatchError for missing property key', () => {
      expect(() =>
        matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { other_key: '1.2.3' })
      ).toThrow(InconclusiveMatchError)
    })

    it('returns false for null property value', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: null })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_gt' }, { version: null })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_tilde' }, { version: null })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_caret' }, { version: null })).toBe(false)
      expect(matchProperty({ key: 'version', value: '1.*', operator: 'semver_wildcard' }, { version: null })).toBe(
        false
      )
    })

    it('throws InconclusiveMatchError for undefined property value', () => {
      expect(() =>
        matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: undefined })
      ).toThrow(InconclusiveMatchError)
    })

    it('throws InconclusiveMatchError for invalid override value', () => {
      expect(() =>
        matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: 'not-a-version' })
      ).toThrow(InconclusiveMatchError)
      expect(() => matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '' })).toThrow(
        InconclusiveMatchError
      )
    })

    it('throws InconclusiveMatchError for invalid flag value', () => {
      expect(() =>
        matchProperty({ key: 'version', value: 'not-a-version', operator: 'semver_eq' }, { version: '1.2.3' })
      ).toThrow(InconclusiveMatchError)
    })
  })

  describe('edge cases', () => {
    it('handles whitespace in values', () => {
      expect(matchProperty({ key: 'version', value: '  1.2.3  ', operator: 'semver_eq' }, { version: '1.2.3' })).toBe(
        true
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '  1.2.3  ' })).toBe(
        true
      )
    })

    // Per semver 2.0.0 §2, numeric identifiers MUST NOT include leading zeros.
    it.each(['01.2.3', '1.02.3', '1.2.03', '1.07.3', '001.2.3'])('rejects leading-zero override value %p', (bad) => {
      expect(() => matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: bad })).toThrow(
        InconclusiveMatchError
      )
    })

    it.each<[string]>([
      ['semver_eq'],
      ['semver_neq'],
      ['semver_gt'],
      ['semver_gte'],
      ['semver_lt'],
      ['semver_lte'],
      ['semver_tilde'],
      ['semver_caret'],
    ])('rejects leading-zero flag value for %s', (operator) => {
      expect(() => matchProperty({ key: 'version', value: '1.07.3', operator }, { version: '1.8.0' })).toThrow(
        InconclusiveMatchError
      )
    })

    it.each(['01.*', '1.07.*'])('rejects leading-zero wildcard pattern %p', (pattern) => {
      expect(() =>
        matchProperty({ key: 'version', value: pattern, operator: 'semver_wildcard' }, { version: '1.2.3' })
      ).toThrow(InconclusiveMatchError)
    })

    it('still accepts literal zero components', () => {
      expect(matchProperty({ key: 'version', value: '0.1.0', operator: 'semver_eq' }, { version: '0.1.0' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '1.0.0', operator: 'semver_eq' }, { version: '1.0.0' })).toBe(true)
      expect(matchProperty({ key: 'version', value: '0.0.0', operator: 'semver_eq' }, { version: '0.0.0' })).toBe(true)
    })

    it('handles 4-part versions', () => {
      expect(matchProperty({ key: 'version', value: '1.2.3.4', operator: 'semver_eq' }, { version: '1.2.3' })).toBe(
        true
      )
      expect(matchProperty({ key: 'version', value: '1.2.3', operator: 'semver_eq' }, { version: '1.2.3.4' })).toBe(
        true
      )
    })

    it('handles numeric property values', () => {
      // Numbers get converted to strings
      expect(matchProperty({ key: 'version', value: '1.0.0', operator: 'semver_eq' }, { version: 1 })).toBe(true)
    })

    it('pre-release suffixes are stripped on both sides', () => {
      expect(
        matchProperty({ key: 'version', value: '1.2.3-beta.1', operator: 'semver_eq' }, { version: '1.2.3-alpha.2' })
      ).toBe(true)
    })
  })
})

describe('relative date parsing', () => {
  vi.useFakeTimers()
  beforeEach(() => {
    vi.setSystemTime(new Date('2020-01-01T12:01:20.134Z'))
  })

  it('invalid input', () => {
    expect(relativeDateParseForFeatureFlagMatching('1')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('1x')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('1.2y')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('1z')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('1s')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('123344000.134m')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('bazinga')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('000bello')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('000hello')).toBe(null)

    expect(relativeDateParseForFeatureFlagMatching('000h')).not.toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('1000h')).not.toBe(null)
  })

  it('overflow', () => {
    expect(relativeDateParseForFeatureFlagMatching('1000000h')).toBe(null)
    expect(relativeDateParseForFeatureFlagMatching('100000000000000000y')).toBe(null)
  })

  it('hour parsing', () => {
    expect(relativeDateParseForFeatureFlagMatching('1h')).toEqual(new Date('2020-01-01T11:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('2h')).toEqual(new Date('2020-01-01T10:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('24h')).toEqual(new Date('2019-12-31T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('30h')).toEqual(new Date('2019-12-31T06:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('48h')).toEqual(new Date('2019-12-30T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('24h')).toEqual(relativeDateParseForFeatureFlagMatching('1d'))
    expect(relativeDateParseForFeatureFlagMatching('48h')).toEqual(relativeDateParseForFeatureFlagMatching('2d'))
  })

  it('day parsing', () => {
    expect(relativeDateParseForFeatureFlagMatching('1d')).toEqual(new Date('2019-12-31T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('2d')).toEqual(new Date('2019-12-30T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('7d')).toEqual(new Date('2019-12-25T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('14d')).toEqual(new Date('2019-12-18T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('30d')).toEqual(new Date('2019-12-02T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('7d')).toEqual(relativeDateParseForFeatureFlagMatching('1w'))
  })

  it('week parsing', () => {
    expect(relativeDateParseForFeatureFlagMatching('1w')).toEqual(new Date('2019-12-25T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('2w')).toEqual(new Date('2019-12-18T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('4w')).toEqual(new Date('2019-12-04T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('8w')).toEqual(new Date('2019-11-06T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('1m')).toEqual(new Date('2019-12-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('4w')).not.toEqual(relativeDateParseForFeatureFlagMatching('1m'))
  })

  it('month parsing', () => {
    expect(relativeDateParseForFeatureFlagMatching('1m')).toEqual(new Date('2019-12-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('2m')).toEqual(new Date('2019-11-01T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('4m')).toEqual(new Date('2019-09-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('5m')).toEqual(new Date('2019-08-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('6m')).toEqual(new Date('2019-07-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('8m')).toEqual(new Date('2019-05-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('10m')).toEqual(new Date('2019-03-01T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('24m')).toEqual(new Date('2018-01-01T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('1y')).toEqual(new Date('2019-01-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('12m')).toEqual(relativeDateParseForFeatureFlagMatching('1y'))

    vi.setSystemTime(new Date('2020-04-03T00:00:00Z'))
    expect(relativeDateParseForFeatureFlagMatching('1m')).toEqual(new Date('2020-03-03T00:00:00Z'))
    expect(relativeDateParseForFeatureFlagMatching('2m')).toEqual(new Date('2020-02-03T00:00:00Z'))
    expect(relativeDateParseForFeatureFlagMatching('4m')).toEqual(new Date('2019-12-03T00:00:00Z'))
    expect(relativeDateParseForFeatureFlagMatching('8m')).toEqual(new Date('2019-08-03T00:00:00Z'))

    expect(relativeDateParseForFeatureFlagMatching('1y')).toEqual(new Date('2019-04-03T00:00:00Z'))
    expect(relativeDateParseForFeatureFlagMatching('12m')).toEqual(relativeDateParseForFeatureFlagMatching('1y'))
  })

  it('year parsing', () => {
    expect(relativeDateParseForFeatureFlagMatching('1y')).toEqual(new Date('2019-01-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('2y')).toEqual(new Date('2018-01-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('4y')).toEqual(new Date('2016-01-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('8y')).toEqual(new Date('2012-01-01T12:01:20.134Z'))

    expect(relativeDateParseForFeatureFlagMatching('1y')).toEqual(new Date('2019-01-01T12:01:20.134Z'))
    expect(relativeDateParseForFeatureFlagMatching('12m')).toEqual(relativeDateParseForFeatureFlagMatching('1y'))
  })
})

// Each test evaluates 1,000 distinct ids, so a busy CI runner can exceed the 5 s default.
describe('consistency tests', { timeout: 30_000 }, () => {
  // # These tests are the same across all libraries
  // # See https://github.com/PostHog/posthog/blob/master/posthog/test/test_feature_flag.py#L627
  // # where this test has directly been copied from.
  // # They ensure that the server and library hash calculations are in sync.

  let posthog: PostHog
  vi.useFakeTimers()

  afterEach(async () => {
    await posthog.shutdown()
  })

  it('is consistent for simple flags', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: '',
          key: 'simple-flag',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 45 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags, decideFlags: {}, flagsStatus: 400 }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const results = [
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
      true,
    ]

    for (const [index, result] of results.entries()) {
      const distinctId = `distinct_id_${index}`
      const value = await posthog.isFeatureEnabled('simple-flag', distinctId)
      expect(value, distinctId).toBe(result)
    }
  })

  it('is consistent for multivariate flags', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Beta Feature',
          key: 'multivariate-flag',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 55 }],
            multivariate: {
              variants: [
                { key: 'first-variant', name: 'First Variant', rollout_percentage: 50 },
                { key: 'second-variant', name: 'Second Variant', rollout_percentage: 20 },
                { key: 'third-variant', name: 'Third Variant', rollout_percentage: 20 },
                { key: 'fourth-variant', name: 'Fourth Variant', rollout_percentage: 5 },
                { key: 'fifth-variant', name: 'Fifth Variant', rollout_percentage: 5 },
              ],
            },
          },
        },
      ],
    }

    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags, decideFlags: {}, flagsStatus: 400 }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    const results = [
      'second-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      'second-variant',
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'third-variant',
      false,
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      'fourth-variant',
      'first-variant',
      false,
      'third-variant',
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      false,
      'third-variant',
      'second-variant',
      'first-variant',
      false,
      'third-variant',
      false,
      false,
      'first-variant',
      'second-variant',
      false,
      'first-variant',
      'first-variant',
      'second-variant',
      false,
      'first-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      'second-variant',
      'second-variant',
      'third-variant',
      'second-variant',
      'first-variant',
      false,
      'first-variant',
      'second-variant',
      'fourth-variant',
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'second-variant',
      false,
      'third-variant',
      false,
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'fifth-variant',
      false,
      'second-variant',
      'first-variant',
      'second-variant',
      false,
      'third-variant',
      'third-variant',
      false,
      false,
      false,
      false,
      'third-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      'third-variant',
      'third-variant',
      false,
      'third-variant',
      'second-variant',
      'third-variant',
      false,
      false,
      'second-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      false,
      'second-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      'second-variant',
      'second-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      'third-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      'fifth-variant',
      'second-variant',
      false,
      'second-variant',
      false,
      'first-variant',
      'third-variant',
      'first-variant',
      'fifth-variant',
      'third-variant',
      false,
      false,
      'fourth-variant',
      false,
      false,
      false,
      false,
      'third-variant',
      false,
      false,
      'third-variant',
      false,
      'first-variant',
      'second-variant',
      'second-variant',
      'second-variant',
      false,
      'first-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      false,
      false,
      false,
      'second-variant',
      false,
      false,
      'first-variant',
      false,
      'first-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      'first-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      'third-variant',
      'third-variant',
      false,
      'second-variant',
      'first-variant',
      false,
      'second-variant',
      'first-variant',
      false,
      'first-variant',
      false,
      false,
      'first-variant',
      'fifth-variant',
      'first-variant',
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'second-variant',
      false,
      'second-variant',
      'third-variant',
      'third-variant',
      false,
      'first-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      'third-variant',
      'first-variant',
      false,
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'second-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      false,
      'second-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      'third-variant',
      false,
      'first-variant',
      false,
      'third-variant',
      false,
      'third-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      'third-variant',
      'first-variant',
      'second-variant',
      'fifth-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      'third-variant',
      false,
      'second-variant',
      'first-variant',
      false,
      false,
      false,
      false,
      'third-variant',
      false,
      false,
      'third-variant',
      false,
      false,
      'first-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      'fourth-variant',
      'fourth-variant',
      'third-variant',
      'second-variant',
      'first-variant',
      'third-variant',
      'fifth-variant',
      false,
      'first-variant',
      'fifth-variant',
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'second-variant',
      'fifth-variant',
      'second-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      false,
      false,
      'third-variant',
      false,
      'second-variant',
      'fifth-variant',
      false,
      'third-variant',
      'first-variant',
      false,
      false,
      'fourth-variant',
      false,
      false,
      'second-variant',
      false,
      false,
      'first-variant',
      'fourth-variant',
      'first-variant',
      'second-variant',
      false,
      false,
      false,
      'first-variant',
      'third-variant',
      'third-variant',
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      false,
      'first-variant',
      'third-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      'second-variant',
      'second-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'fifth-variant',
      'first-variant',
      false,
      false,
      false,
      'second-variant',
      'third-variant',
      'first-variant',
      'fourth-variant',
      'first-variant',
      'third-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      'third-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      false,
      'fourth-variant',
      'fifth-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      'first-variant',
      'second-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      false,
      'first-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      'third-variant',
      'third-variant',
      'first-variant',
      false,
      false,
      'second-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'second-variant',
      'first-variant',
      false,
      'first-variant',
      'third-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'third-variant',
      'third-variant',
      false,
      false,
      false,
      false,
      'third-variant',
      'fourth-variant',
      'fourth-variant',
      'first-variant',
      'second-variant',
      false,
      'first-variant',
      false,
      'second-variant',
      'first-variant',
      'third-variant',
      false,
      'third-variant',
      false,
      'first-variant',
      'first-variant',
      'third-variant',
      false,
      false,
      false,
      'fourth-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      'fourth-variant',
      false,
      'first-variant',
      'third-variant',
      'first-variant',
      false,
      false,
      'third-variant',
      false,
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      'third-variant',
      'second-variant',
      'fourth-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      'second-variant',
      'first-variant',
      'second-variant',
      false,
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      'second-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'third-variant',
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      'fifth-variant',
      'fourth-variant',
      'first-variant',
      'second-variant',
      false,
      'fourth-variant',
      false,
      false,
      false,
      'fourth-variant',
      false,
      false,
      'third-variant',
      false,
      false,
      false,
      'first-variant',
      'third-variant',
      'third-variant',
      'second-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      'second-variant',
      false,
      false,
      'first-variant',
      false,
      'second-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      'second-variant',
      false,
      false,
      'fifth-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'second-variant',
      'third-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      'third-variant',
      'first-variant',
      false,
      false,
      false,
      false,
      'fourth-variant',
      'first-variant',
      false,
      false,
      false,
      'third-variant',
      false,
      false,
      'second-variant',
      'first-variant',
      false,
      false,
      'second-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      false,
      'second-variant',
      'third-variant',
      'second-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      'first-variant',
      false,
      'second-variant',
      false,
      false,
      false,
      false,
      'first-variant',
      false,
      'third-variant',
      false,
      'first-variant',
      false,
      false,
      'second-variant',
      'third-variant',
      'second-variant',
      'fourth-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      false,
      'second-variant',
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      false,
      'second-variant',
      false,
      false,
      false,
      false,
      'second-variant',
      false,
      'first-variant',
      false,
      'third-variant',
      false,
      false,
      'first-variant',
      'third-variant',
      false,
      'third-variant',
      false,
      false,
      'second-variant',
      false,
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      'second-variant',
      false,
      false,
      'first-variant',
      'third-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'second-variant',
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'fifth-variant',
      false,
      false,
      false,
      'first-variant',
      false,
      'third-variant',
      false,
      false,
      'second-variant',
      false,
      false,
      false,
      false,
      false,
      'fourth-variant',
      'second-variant',
      'first-variant',
      'second-variant',
      false,
      'second-variant',
      false,
      'second-variant',
      false,
      'first-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      'second-variant',
      false,
      'first-variant',
      false,
      'fifth-variant',
      false,
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      false,
      'first-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      false,
      'fifth-variant',
      false,
      false,
      'third-variant',
      false,
      'third-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      'third-variant',
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      'second-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      'fifth-variant',
      'first-variant',
      false,
      false,
      'fourth-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      'fourth-variant',
      'first-variant',
      false,
      'second-variant',
      'third-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'third-variant',
      'third-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      'second-variant',
      false,
      false,
      'second-variant',
      false,
      'third-variant',
      'first-variant',
      'second-variant',
      'fifth-variant',
      'first-variant',
      'first-variant',
      false,
      'first-variant',
      'fifth-variant',
      false,
      false,
      false,
      'third-variant',
      'first-variant',
      'first-variant',
      'second-variant',
      'fourth-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      false,
      false,
      false,
      'second-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      'third-variant',
      false,
      'first-variant',
      false,
      'third-variant',
      'third-variant',
      'first-variant',
      'first-variant',
      false,
      'second-variant',
      false,
      'second-variant',
      'first-variant',
      false,
      false,
      false,
      'second-variant',
      false,
      'third-variant',
      false,
      'first-variant',
      'fifth-variant',
      'first-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'fourth-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'fifth-variant',
      false,
      false,
      false,
      'second-variant',
      false,
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      'second-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      'third-variant',
      'first-variant',
      false,
      'second-variant',
      false,
      false,
      'third-variant',
      'second-variant',
      'third-variant',
      false,
      'first-variant',
      'third-variant',
      'second-variant',
      'first-variant',
      'third-variant',
      false,
      false,
      'first-variant',
      'first-variant',
      false,
      false,
      false,
      'first-variant',
      'third-variant',
      'second-variant',
      'first-variant',
      'first-variant',
      'first-variant',
      false,
      'third-variant',
      'second-variant',
      'third-variant',
      false,
      false,
      'third-variant',
      'first-variant',
      false,
      'first-variant',
    ]

    for (const [index, result] of results.entries()) {
      const distinctId = `distinct_id_${index}`
      const value = await posthog.getFeatureFlag('multivariate-flag', distinctId)
      expect(value, distinctId).toBe(result)
    }
  })
})

describe('quota limiting', () => {
  it('should clear local flags when quota limited', async () => {
    const consoleSpy = vi.spyOn(console, 'warn')
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: {
          flags: [
            {
              id: 1,
              key: 'quota-flag',
              active: true,
              filters: {
                groups: [{ properties: [], rollout_percentage: 100 }],
                payloads: { true: 'quota-payload' },
              },
            },
          ],
        },
      })
    )

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    try {
      posthog.debug(true)
      await posthog.reloadFeatureFlags()
      expect(await posthog.getAllFlagsAndPayloads('distinct-id', { onlyEvaluateLocally: true })).toEqual({
        featureFlags: { 'quota-flag': true },
        featureFlagPayloads: { 'quota-flag': 'quota-payload' },
      })

      mockedFetch.mockImplementation(apiImplementation({ localFlagsStatus: 402 }))
      await posthog.reloadFeatureFlags()

      expect(await posthog.getAllFlagsAndPayloads('distinct-id', { onlyEvaluateLocally: true })).toEqual({
        featureFlags: {},
        featureFlagPayloads: {},
      })
      expect(await posthog.getFeatureFlag('quota-flag', 'distinct-id', { onlyEvaluateLocally: true })).toBeUndefined()
      expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
      expect(consoleSpy).toHaveBeenCalledWith(
        '[FEATURE FLAGS] Feature flags quota limit exceeded - unsetting all local flags. Learn more about billing limits at https://posthog.com/docs/billing/limits-alerts'
      )
    } finally {
      try {
        await posthog.shutdown()
      } finally {
        consoleSpy.mockRestore()
      }
    }
  })

  it('should load local flags again when the quota resets, though the definitions did not change', async () => {
    let quotaLimited = false
    const sentEtags: (string | undefined)[] = []
    // Like the definitions service: it checks the quota first, then answers a matching ETag with 304.
    const fetchDefinitions = vi.fn(async (_url: string, options: any) => {
      const ifNoneMatch = options.headers['If-None-Match']
      sentEtags.push(ifNoneMatch)
      const status = quotaLimited ? 402 : ifNoneMatch === '"unchanged"' ? 304 : 200
      return {
        status,
        headers: { get: (name: string) => (name === 'ETag' && !quotaLimited ? '"unchanged"' : null) },
        text: async () => '',
        json: async () => ({
          flags: [
            {
              id: 1,
              key: 'quota-flag',
              active: true,
              filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
            },
          ],
        }),
      }
    })
    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: fetchDefinitions as any,
      sendFeatureFlagEvent: false,
      ...posthogImmediateResolveOptions,
    })
    const evaluateLocally = () => posthog.getFeatureFlag('quota-flag', 'distinct-id', { onlyEvaluateLocally: true })

    try {
      await posthog.reloadFeatureFlags()
      expect(await evaluateLocally()).toBe(true)

      quotaLimited = true
      await posthog.reloadFeatureFlags()
      expect(await evaluateLocally()).toBeUndefined()

      quotaLimited = false
      await posthog.reloadFeatureFlags()
      expect(await evaluateLocally()).toBe(true)
      expect(sentEtags).toEqual([undefined, '"unchanged"', undefined])
    } finally {
      await posthog.shutdown()
    }
  })
})

describe('fetch context handling', () => {
  it('should call fetch without bound context to avoid illegal invocation errors in edge environments', async () => {
    let fetchContext: any
    const mockFetch = vi.fn(function (this: any, ..._args: unknown[]) {
      fetchContext = this
      return Promise.resolve(
        new Response(
          JSON.stringify({
            flags: [],
            featureFlagPayloads: {},
          })
        )
      )
    })

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      ...posthogImmediateResolveOptions,
    })

    try {
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalled()
      expect(fetchContext).toBeUndefined()
    } finally {
      await posthog.shutdown()
    }
  })
})

describe('feature flag definition request timeout', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    vi.useRealTimers()
    await posthog.shutdown()
    vi.useFakeTimers()
  })

  const successfulFlagDefinitions = {
    flags: [
      {
        id: 1,
        key: 'body-timeout-flag',
        active: true,
        filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
      },
    ],
    group_type_mapping: {},
    cohorts: {},
  }

  it('aborts a stalled 200 response body without pinning reload, local evaluation, or polling', async () => {
    const signals: AbortSignal[] = []
    const fetchDefinitions = vi.fn((_url: string, options: { signal?: AbortSignal }) => {
      const signal = options.signal
      if (!signal) {
        throw new Error('Expected feature flag definition request to include an AbortSignal')
      }
      signals.push(signal)

      return Promise.resolve({
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(''),
        json: () => {
          if (signals.length === 3) {
            return Promise.resolve(successfulFlagDefinitions)
          }

          return new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              const error = new Error('The operation was aborted')
              error.name = 'AbortError'
              reject(error)
            })
          })
        },
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: fetchDefinitions as any,
      requestTimeout: 10,
      featureFlagsPollingInterval: 5000,
      ...posthogImmediateResolveOptions,
    })

    const reloadPromise = posthog.reloadFeatureFlags()
    expect(signals).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(10)

    expect(signals[0].aborted).toBe(true)
    await expect(reloadPromise).resolves.toBeUndefined()

    const evaluationPromise = posthog.getFeatureFlag('body-timeout-flag', 'distinct-id', {
      onlyEvaluateLocally: true,
      sendFeatureFlagEvents: false,
    })
    expect(signals).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(10)

    expect(signals[1].aborted).toBe(true)
    await expect(evaluationPromise).resolves.toBeUndefined()

    await vi.advanceTimersByTimeAsync(5000)

    expect(fetchDefinitions).toHaveBeenCalledTimes(3)
    await expect(
      posthog.getFeatureFlag('body-timeout-flag', 'distinct-id', {
        onlyEvaluateLocally: true,
        sendFeatureFlagEvents: false,
      })
    ).resolves.toBe(true)
  })

  it('allows a slow 200 response body to complete before the deadline and clears its timer', async () => {
    let signal: AbortSignal | undefined
    const fetchDefinitions = vi.fn((_url: string, options: { signal?: AbortSignal }) => {
      signal = options.signal
      if (!signal) {
        throw new Error('Expected feature flag definition request to include an AbortSignal')
      }

      return Promise.resolve({
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(''),
        json: () =>
          new Promise((resolve, reject) => {
            const bodyTimer = setTimeout(() => resolve(successfulFlagDefinitions), 5)
            signal?.addEventListener('abort', () => {
              clearTimeout(bodyTimer)
              const error = new Error('The operation was aborted')
              error.name = 'AbortError'
              reject(error)
            })
          }),
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: fetchDefinitions as any,
      requestTimeout: 10,
      featureFlagsPollingInterval: 60000,
      ...posthogImmediateResolveOptions,
    })

    const reloadPromise = posthog.reloadFeatureFlags()
    await vi.advanceTimersByTimeAsync(5)

    await expect(reloadPromise).resolves.toBeUndefined()
    expect(signal?.aborted).toBe(false)
    await expect(
      posthog.getFeatureFlag('body-timeout-flag', 'distinct-id', {
        onlyEvaluateLocally: true,
        sendFeatureFlagEvents: false,
      })
    ).resolves.toBe(true)

    await vi.advanceTimersByTimeAsync(5)

    expect(signal?.aborted).toBe(false)
  })

  it('clears the request timer after consuming a 200 response as text and preserves its body', async () => {
    const signals: AbortSignal[] = []
    const body = { cancel: vi.fn() } as unknown as ReadableStream<Uint8Array>
    const fetchDefinitions = vi.fn((_url: string, options: { signal?: AbortSignal }) => {
      if (!options.signal) {
        throw new Error('Expected feature flag definition request to include an AbortSignal')
      }
      signals.push(options.signal)
      return Promise.resolve({
        status: 200,
        headers: { get: () => null },
        body,
        text: () => Promise.resolve('response body'),
        json: () => Promise.resolve(successfulFlagDefinitions),
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: fetchDefinitions as any,
      requestTimeout: 10,
      featureFlagsPollingInterval: 60000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(fetchDefinitions).toHaveBeenCalledTimes(1)

    const response = await (posthog as any).featureFlagsPoller._requestFeatureFlagDefinitions()

    expect(fetchDefinitions).toHaveBeenCalledTimes(2)
    expect(signals[1]).not.toBe(signals[0])
    expect(response.body).toBe(body)
    await expect(response.text()).resolves.toBe('response body')
    await vi.advanceTimersByTimeAsync(10)

    expect(signals[1].aborted).toBe(false)
  })

  it.each([304, 500])('clears the request timer for a %i response without consuming its body', async (status) => {
    let signal: AbortSignal | undefined
    const json = vi.fn()
    const fetchDefinitions = vi.fn((_url: string, options: { signal?: AbortSignal }) => {
      signal = options.signal
      return Promise.resolve({
        status,
        headers: { get: () => (status === 304 ? 'etag' : null) },
        text: () => Promise.resolve(''),
        json,
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: fetchDefinitions as any,
      requestTimeout: 10,
      featureFlagsPollingInterval: 60000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    await vi.advanceTimersByTimeAsync(10)

    expect(json).not.toHaveBeenCalled()
    expect(signal?.aborted).toBe(false)
  })
})

describe('ETag support for local evaluation polling', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    vi.useRealTimers()
    await posthog.shutdown()
    vi.useFakeTimers()
  })

  it('stores ETag from response and sends it on subsequent requests', async () => {
    const flags = {
      flags: [{ id: 1, key: 'test-flag', active: true }],
      group_type_mapping: {},
      cohorts: {},
    }

    // Track all fetch calls
    const fetchCalls: { url: string; options: any }[] = []
    const mockFetch = vi.fn((url: string, options: any) => {
      fetchCalls.push({ url, options })
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () => Promise.resolve(flags),
        headers: {
          get: (name: string) => (name === 'ETag' ? '"abc123"' : null),
        },
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      ...posthogImmediateResolveOptions,
    })

    // Wait deterministically for the constructor-started load to finish.
    await posthog.reloadFeatureFlags()

    // First call should not have If-None-Match header
    expect(fetchCalls[0].options.headers['If-None-Match']).toBeUndefined()

    // Trigger a reload
    await posthog.reloadFeatureFlags()

    // Second call should have If-None-Match header with the ETag
    expect(fetchCalls[1].options.headers['If-None-Match']).toBe('"abc123"')
  })

  it('handles 304 Not Modified response by keeping cached flags', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          key: 'test-flag',
          active: true,
          filters: {
            groups: [{ rollout_percentage: 100 }],
          },
        },
      ],
      group_type_mapping: {},
      cohorts: {},
    }

    // Track all fetch calls to verify headers
    const fetchCalls: { url: string; options: any }[] = []
    let callCount = 0
    const mockFetch = vi.fn((url: string, options: any) => {
      fetchCalls.push({ url, options })
      callCount++
      if (callCount === 1) {
        // First call: return full response with ETag
        return Promise.resolve({
          status: 200,
          text: () => Promise.resolve('ok'),
          json: () => Promise.resolve(flags),
          headers: {
            get: (name: string) => (name === 'ETag' ? '"test-etag"' : null),
          },
        })
      } else {
        // Second call: return 304 Not Modified
        return Promise.resolve({
          status: 304,
          text: () => Promise.resolve(''),
          json: () => Promise.reject(new Error('No body on 304')),
          headers: {
            get: (name: string) => (name === 'ETag' ? '"test-etag"' : null),
          },
        })
      }
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      ...posthogImmediateResolveOptions,
    })

    // Wait deterministically for the constructor-started load to finish.
    await posthog.reloadFeatureFlags()

    // First call should not have If-None-Match header
    expect(fetchCalls[0].options.headers['If-None-Match']).toBeUndefined()

    // Verify flags were loaded locally
    expect((posthog as any).featureFlagsPoller.featureFlagsByKey['test-flag']?.active).toBe(true)

    // Trigger a reload (should get 304)
    await posthog.reloadFeatureFlags()

    // Verify the request that triggered 304 included the If-None-Match header
    expect(fetchCalls[1].options.headers['If-None-Match']).toBe('"test-etag"')

    // Verify flags are still available locally after 304
    expect((posthog as any).featureFlagsPoller.featureFlagsByKey['test-flag']?.active).toBe(true)

    // Verify fetch was called twice
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('updates ETag when flags change', async () => {
    let callCount = 0
    const mockFetch = vi.fn(() => {
      callCount++
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () =>
          Promise.resolve({
            flags: [{ id: 1, key: `flag-v${callCount}`, active: true }],
            group_type_mapping: {},
            cohorts: {},
          }),
        headers: {
          get: (name: string) => (name === 'ETag' ? `"etag-v${callCount}"` : null),
        },
      })
    })

    const fetchCalls: { url: string; options: any }[] = []
    const wrappedFetch = vi.fn((url: string, options: any) => {
      fetchCalls.push({ url, options })
      return mockFetch()
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: wrappedFetch,
      ...posthogImmediateResolveOptions,
    })

    // Wait deterministically for the constructor-started load to finish.
    await posthog.reloadFeatureFlags()

    // First call - no ETag
    expect(fetchCalls[0].options.headers['If-None-Match']).toBeUndefined()

    // Second call
    await posthog.reloadFeatureFlags()
    expect(fetchCalls[1].options.headers['If-None-Match']).toBe('"etag-v1"')

    // Third call
    await posthog.reloadFeatureFlags()
    expect(fetchCalls[2].options.headers['If-None-Match']).toBe('"etag-v2"')
  })

  it('clears ETag when server stops sending it', async () => {
    let callCount = 0
    const mockFetch = vi.fn(() => {
      callCount++
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () =>
          Promise.resolve({
            flags: [{ id: 1, key: 'test-flag', active: true }],
            group_type_mapping: {},
            cohorts: {},
          }),
        headers: {
          // Only return ETag on first call
          get: (name: string) => (name === 'ETag' && callCount === 1 ? '"initial-etag"' : null),
        },
      })
    })

    const fetchCalls: { url: string; options: any }[] = []
    const wrappedFetch = vi.fn((url: string, options: any) => {
      fetchCalls.push({ url, options })
      return mockFetch()
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: wrappedFetch,
      ...posthogImmediateResolveOptions,
    })

    // Wait deterministically for the constructor-started load to finish.
    await posthog.reloadFeatureFlags()

    // Second call should have the ETag from first response
    await posthog.reloadFeatureFlags()
    expect(fetchCalls[1].options.headers['If-None-Match']).toBe('"initial-etag"')

    // Third call should not have ETag (server stopped sending it)
    await posthog.reloadFeatureFlags()
    expect(fetchCalls[2].options.headers['If-None-Match']).toBeUndefined()
  })

  it('resets backoff on 304 response', async () => {
    const mockFetch = vi.fn(() => {
      const call = mockFetch.mock.calls.length
      const status = call === 2 || call === 5 ? 401 : call === 1 ? 200 : 304
      return Promise.resolve({
        status,
        text: () => Promise.resolve(''),
        json: () =>
          Promise.resolve({
            flags: [
              {
                id: 1,
                key: 'test-flag',
                active: true,
                filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
              },
            ],
            group_type_mapping: {},
            cohorts: {},
          }),
        headers: { get: () => '"test-etag"' },
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      sendFeatureFlagEvent: false,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(9999)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(await posthog.getFeatureFlag('test-flag', 'user', { onlyEvaluateLocally: true })).toBe(true)

    // Recovery restores the base cadence; another failure starts at the first backoff step.
    await vi.advanceTimersByTimeAsync(4999)
    expect(mockFetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(5000)
    expect(mockFetch).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(9999)
    expect(mockFetch).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(6)
  })

  it('updates ETag when server sends new ETag with 304 response', async () => {
    let callCount = 0
    const fetchCalls: { url: string; options: any }[] = []
    const mockFetch = vi.fn((url: string, options: any) => {
      fetchCalls.push({ url, options })
      callCount++
      if (callCount === 1) {
        // First call: return full response with initial ETag
        return Promise.resolve({
          status: 200,
          text: () => Promise.resolve('ok'),
          json: () =>
            Promise.resolve({
              flags: [{ id: 1, key: 'test-flag', active: true }],
              group_type_mapping: {},
              cohorts: {},
            }),
          headers: {
            get: (name: string) => (name === 'ETag' ? '"etag-v1"' : null),
          },
        })
      } else if (callCount === 2) {
        // Second call: return 304 with updated ETag
        return Promise.resolve({
          status: 304,
          text: () => Promise.resolve(''),
          json: () => Promise.reject(new Error('No body on 304')),
          headers: {
            get: (name: string) => (name === 'ETag' ? '"etag-v2"' : null),
          },
        })
      } else {
        // Third call: return 304
        return Promise.resolve({
          status: 304,
          text: () => Promise.resolve(''),
          json: () => Promise.reject(new Error('No body on 304')),
          headers: {
            get: () => null,
          },
        })
      }
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      ...posthogImmediateResolveOptions,
    })

    // Wait deterministically for the constructor-started load to finish.
    await posthog.reloadFeatureFlags()

    // First call has no ETag
    expect(fetchCalls[0].options.headers['If-None-Match']).toBeUndefined()

    // Second call uses initial ETag
    await posthog.reloadFeatureFlags()
    expect(fetchCalls[1].options.headers['If-None-Match']).toBe('"etag-v1"')

    // Third call should use the updated ETag from the 304 response
    await posthog.reloadFeatureFlags()
    expect(fetchCalls[2].options.headers['If-None-Match']).toBe('"etag-v2"')
  })
})

describe('local evaluation poll scheduling', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    vi.useRealTimers()
    await posthog.shutdown(100).catch(() => undefined)
    vi.useFakeTimers()
  })

  it.each([null, 0])(
    'loads and manually refreshes local definitions without scheduling polls when the interval is %s',
    async (featureFlagsPollingInterval) => {
      let enabled = true
      const mockFetch = vi.fn(async () => ({
        status: 200,
        json: async () => ({
          flags: [{ id: 1, key: 'manual-flag', active: enabled, filters: { groups: [{}] } }],
          group_type_mapping: {},
          cohorts: {},
        }),
        headers: { get: () => null },
      }))
      posthog = new PostHog('TEST_API_KEY', {
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        fetch: mockFetch,
        featureFlagsPollingInterval,
        ...posthogImmediateResolveOptions,
      })

      // Join the initial load started by the constructor.
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(
        await posthog.getFeatureFlag('manual-flag', 'user', {
          onlyEvaluateLocally: true,
          sendFeatureFlagEvents: false,
        })
      ).toBe(true)

      enabled = false
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(
        await posthog.getFeatureFlag('manual-flag', 'user', {
          onlyEvaluateLocally: true,
          sendFeatureFlagEvents: false,
        })
      ).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it.each([null, 0])(
    'keeps on-demand error backoff without scheduling polls when the interval is %s',
    async (featureFlagsPollingInterval) => {
      const mockFetch = vi.fn(async () => ({
        status: 429,
        headers: { get: () => null },
      }))
      posthog = new PostHog('TEST_API_KEY', {
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        fetch: mockFetch,
        featureFlagsPollingInterval,
        ...posthogImmediateResolveOptions,
      })
      posthog.on('error', () => undefined)

      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      await posthog.getFeatureFlag('manual-flag', 'user', {
        onlyEvaluateLocally: true,
        sendFeatureFlagEvents: false,
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  describe('read-triggered retries of a failed first load while polling is disabled', () => {
    const readFlag = (): Promise<unknown> =>
      posthog.getFeatureFlag('beta-ui', 'user', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })
    const definitions = {
      status: 200,
      json: async () => ({
        flags: [{ id: 1, key: 'beta-ui', active: true, filters: { groups: [{ rollout_percentage: 100 }] } }],
        group_type_mapping: {},
        cohorts: {},
      }),
      headers: { get: () => null },
    }
    const createClient = (mockFetch: any): void => {
      posthog = new PostHog('TEST_API_KEY', {
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        fetch: mockFetch,
        featureFlagsPollingInterval: 0,
        ...posthogImmediateResolveOptions,
      })
    }

    it.each([
      ['a 503 response', async () => ({ status: 503, headers: { get: () => null } })],
      [
        'a network error',
        async () => {
          throw new Error('network down')
        },
      ],
    ])('backs off from 5s, doubling up to 60s, after %s', async (_name, failure) => {
      const mockFetch = vi.fn(failure)
      createClient(mockFetch)
      // Join the failed startup load.
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(1)

      for (let i = 0; i < 20; i++) {
        await vi.advanceTimersByTimeAsync(50)
        expect(await readFlag()).toBeUndefined()
      }
      expect(mockFetch).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(4000)
      await readFlag()
      expect(mockFetch).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(5000)
      await readFlag()
      expect(mockFetch).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(5000)
      await readFlag()
      expect(mockFetch).toHaveBeenCalledTimes(3)

      // Backoffs of 20s, 40s, then capped at 60s.
      for (const backoff of [20_000, 40_000, 60_000, 60_000]) {
        await vi.advanceTimersByTimeAsync(backoff - 1)
        await readFlag()
        const calls = mockFetch.mock.calls.length
        await vi.advanceTimersByTimeAsync(1)
        await readFlag()
        expect(mockFetch).toHaveBeenCalledTimes(calls + 1)
      }
      expect(vi.getTimerCount()).toBe(0)
    })

    it('stops read-triggered loads after a retry succeeds', async () => {
      let fail = true
      const mockFetch = vi.fn(async () => (fail ? { status: 503, headers: { get: () => null } } : definitions))
      createClient(mockFetch)
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(1)

      fail = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await readFlag()).toBe(true)
      expect(mockFetch).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(30 * 60_000)
      expect(await readFlag()).toBe(true)
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('lets a manual refresh bypass the backoff and end the retries', async () => {
      let fail = true
      const mockFetch = vi.fn(async () => (fail ? { status: 503, headers: { get: () => null } } : definitions))
      createClient(mockFetch)
      await posthog.reloadFeatureFlags()
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(2)

      fail = false
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(3)

      await vi.advanceTimersByTimeAsync(30 * 60_000)
      expect(await readFlag()).toBe(true)
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('lets a read during the backoff join an in-flight manual refresh', async () => {
      let resolveRetry!: (response: any) => void
      const mockFetch = vi
        .fn()
        .mockImplementationOnce(async () => ({ status: 503, headers: { get: () => null } }))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveRetry = resolve
            })
        )
      createClient(mockFetch)
      await posthog.reloadFeatureFlags()
      expect(mockFetch).toHaveBeenCalledTimes(1)

      const refresh = posthog.reloadFeatureFlags()
      const read = readFlag()
      await vi.advanceTimersByTimeAsync(0)
      resolveRetry(definitions)
      await refresh

      expect(await read).toBe(true)
      // The startup load plus the single manual retry that the read joined.
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
  })

  it('schedules the next poll after a slow fetch completes', async () => {
    let resolveFetch!: (response: any) => void
    const deferredFetch = new Promise<any>((resolve) => {
      resolveFetch = resolve
    })
    const mockFetch = vi.fn(() => deferredFetch)

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      ...posthogImmediateResolveOptions,
    })

    const initialLoad = posthog.reloadFeatureFlags()
    expect(mockFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(5000)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    resolveFetch({
      status: 200,
      json: () => Promise.resolve({ flags: [], group_type_mapping: {}, cohorts: {} }),
      headers: { get: () => null },
    })
    await initialLoad

    await vi.advanceTimersByTimeAsync(4999)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('does not schedule another poll when stopped during a slow fetch', async () => {
    let resolveFetch!: (response: any) => void
    const deferredFetch = new Promise<any>((resolve) => {
      resolveFetch = resolve
    })
    const mockFetch = vi.fn(() => deferredFetch)

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      ...posthogImmediateResolveOptions,
    })

    const initialLoad = posthog.reloadFeatureFlags()
    await posthog.featureFlagsPoller?.stopPoller()

    resolveFetch({
      status: 200,
      json: () => Promise.resolve({ flags: [], group_type_mapping: {}, cohorts: {} }),
      headers: { get: () => null },
    })
    await initialLoad
    await vi.advanceTimersByTimeAsync(5000)

    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe('error handling and backoff', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    vi.useRealTimers()
    await posthog.shutdown(100).catch(() => undefined)
    vi.useFakeTimers()
  })

  /**
   * Helper to create a mock fetch that returns a specific status code for flag requests.
   * Returns 200 for all other endpoints.
   */
  function createMockFetch(statusCode: number, onFlagFetch?: () => void): vi.Mock & { callCount: number } {
    let callCount = 0
    const mockFetch = vi.fn((url: string) => {
      if ((url as string).includes('flags/definitions')) {
        callCount++
        onFlagFetch?.()
        return Promise.resolve({
          status: statusCode,
          text: () => Promise.resolve(statusCode === 401 ? 'Unauthorized' : 'Error'),
          json: () => Promise.resolve({ error: 'Error' }),
          headers: {
            get: () => null,
          },
        })
      }

      // Handle other endpoints (batch, etc.)
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () => Promise.resolve({ status: 'ok' }),
      })
    }) as vi.Mock & { callCount: number }

    Object.defineProperty(mockFetch, 'callCount', {
      get: () => callCount,
    })

    return mockFetch
  }

  it.each([401, 403, 429])('should schedule the next poll using updated backoff after %i', async (statusCode) => {
    const mockFetch = createMockFetch(statusCode)

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(mockFetch.callCount).toBe(1)

    await vi.advanceTimersByTimeAsync(9999)
    expect(mockFetch.callCount).toBe(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch.callCount).toBe(2)
  })

  it.each([401, 403, 429])(
    'should not poll sooner than a polling interval above the backoff cap after %i',
    async (statusCode) => {
      const mockFetch = createMockFetch(statusCode)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        fetch: mockFetch,
        featureFlagsPollingInterval: 300_000,
        ...posthogImmediateResolveOptions,
      })

      await posthog.reloadFeatureFlags()
      expect(mockFetch.callCount).toBe(1)

      await vi.advanceTimersByTimeAsync(299_999)
      expect(mockFetch.callCount).toBe(1)

      await vi.advanceTimersByTimeAsync(1)
      expect(mockFetch.callCount).toBe(2)
    }
  )

  it('should block on-demand fetches during backoff period after 401', async () => {
    const mockFetch = createMockFetch(401)

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 30000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(mockFetch.callCount).toBe(1)

    // On-demand fetches should be blocked during backoff
    await posthog.getFeatureFlag('test-flag', 'user-1', { onlyEvaluateLocally: true })
    await posthog.getFeatureFlag('test-flag', 'user-2', { onlyEvaluateLocally: true })
    await posthog.getFeatureFlag('test-flag', 'user-3', { onlyEvaluateLocally: true })

    expect(mockFetch.callCount).toBe(1)
  })

  it('should block on-demand fetches during backoff period after 403', async () => {
    const mockFetch = createMockFetch(403)

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 30000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(mockFetch.callCount).toBe(1)

    // On-demand fetches should be blocked during backoff
    await posthog.getFeatureFlag('test-flag', 'user-1', { onlyEvaluateLocally: true })
    await posthog.getFeatureFlag('test-flag', 'user-2', { onlyEvaluateLocally: true })

    expect(mockFetch.callCount).toBe(1)
  })

  it('should block on-demand fetches during backoff period after 429', async () => {
    const mockFetch = createMockFetch(429)

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 30000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(mockFetch.callCount).toBe(1)

    // On-demand fetches should be blocked during backoff
    await posthog.getFeatureFlag('test-flag', 'user-1', { onlyEvaluateLocally: true })
    await posthog.getFeatureFlag('test-flag', 'user-2', { onlyEvaluateLocally: true })

    expect(mockFetch.callCount).toBe(1)
  })

  it('should allow on-demand fetches after backoff period expires', async () => {
    let fetchCallCount = 0
    // Track time to simulate time passing
    let mockTime = Date.now()

    const mockFetch = vi.fn((url: string) => {
      if ((url as string).includes('flags/definitions')) {
        fetchCallCount++
        // Always return 401 to keep triggering backoff
        return Promise.resolve({
          status: 401,
          text: () => Promise.resolve('Unauthorized'),
          json: () => Promise.resolve({ error: 'Invalid API key' }),
          headers: {
            get: () => null,
          },
        })
      }
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () => Promise.resolve({ status: 'ok' }),
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(fetchCallCount).toBe(1)

    // On-demand fetch should be blocked during backoff
    await posthog.getFeatureFlag('test-flag', 'user-1', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(1)

    // Advance mock time past the exponential backoff period
    // After first 401: backOffCount=1, interval = min(60000, 5000 * 2^1) = 10000ms
    mockTime += 10001
    vi.setSystemTime(mockTime)

    // Now on-demand fetch should be allowed (backoff expired based on Date.now())
    await posthog.getFeatureFlag('test-flag', 'user-2', { onlyEvaluateLocally: true })

    // fetchCallCount should be 2 (on-demand fetch was allowed after backoff expired)
    expect(fetchCallCount).toBe(2)
  })

  it('should increase backoff intervals exponentially (10s → 20s → 40s)', async () => {
    // Verifies exponential backoff: interval = min(60s, baseInterval * 2^backoffCount)
    // With baseInterval=5000ms: 10000ms → 20000ms → 40000ms

    let fetchCallCount = 0
    let mockTime = Date.now()

    const mockFetch = vi.fn((url: string) => {
      if ((url as string).includes('flags/definitions')) {
        fetchCallCount++
        return Promise.resolve({
          status: 401,
          text: () => Promise.resolve('Unauthorized'),
          json: () => Promise.resolve({ error: 'Invalid API key' }),
          headers: { get: () => null },
        })
      }
      return Promise.resolve({ status: 200, text: () => Promise.resolve('ok'), json: () => Promise.resolve({}) })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(fetchCallCount).toBe(1) // Initial fetch, backoff = 10s

    // Advance past 10s backoff, trigger second error
    mockTime += 10001
    vi.setSystemTime(mockTime)
    await posthog.getFeatureFlag('test', 'user', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(2) // backoff now = 20s

    // 10s is NOT enough anymore
    mockTime += 10001
    vi.setSystemTime(mockTime)
    await posthog.getFeatureFlag('test', 'user', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(2) // Still blocked

    // 20s total is enough
    mockTime += 10000
    vi.setSystemTime(mockTime)
    await posthog.getFeatureFlag('test', 'user', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(3) // backoff now = 40s

    // 20s is NOT enough anymore
    mockTime += 20001
    vi.setSystemTime(mockTime)
    await posthog.getFeatureFlag('test', 'user', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(3) // Still blocked

    // 40s total is enough
    mockTime += 20000
    vi.setSystemTime(mockTime)
    await posthog.getFeatureFlag('test', 'user', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(4) // Exponential backoff verified!
  })

  it('should clear backoff after successful response', async () => {
    const mockFetch = vi.fn(() => {
      const call = mockFetch.mock.calls.length
      const status = call === 2 || call === 5 ? 401 : 200
      return Promise.resolve({
        status,
        text: () => Promise.resolve(''),
        json: () =>
          Promise.resolve({
            flags: [
              {
                id: 1,
                key: 'test-flag',
                active: true,
                filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
              },
            ],
            group_type_mapping: {},
            cohorts: {},
          }),
        headers: { get: () => '"test-etag"' },
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 5000,
      sendFeatureFlagEvent: false,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(9999)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(await posthog.getFeatureFlag('test-flag', 'user', { onlyEvaluateLocally: true })).toBe(true)

    // Recovery restores the base cadence; another failure starts at the first backoff step.
    await vi.advanceTimersByTimeAsync(4999)
    expect(mockFetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(5000)
    expect(mockFetch).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(9999)
    expect(mockFetch).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockFetch).toHaveBeenCalledTimes(6)
  })

  it('should allow reloadFeatureFlags() to bypass backoff', async () => {
    let fetchCallCount = 0
    const mockFetch = vi.fn((url: string) => {
      if ((url as string).includes('flags/definitions')) {
        fetchCallCount++
        // Always return 401 to keep backoff active
        return Promise.resolve({
          status: 401,
          text: () => Promise.resolve('Unauthorized'),
          json: () => Promise.resolve({ error: 'Invalid API key' }),
          headers: {
            get: () => null,
          },
        })
      }
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () => Promise.resolve({ status: 'ok' }),
      })
    })

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetch: mockFetch,
      featureFlagsPollingInterval: 30000,
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(fetchCallCount).toBe(1) // Initial fetch

    // On-demand fetch should be blocked
    await posthog.getFeatureFlag('test-flag', 'user-1', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(1) // Still blocked

    // reloadFeatureFlags uses forceReload=true internally, should bypass backoff
    await posthog.reloadFeatureFlags()

    // reloadFeatureFlags should have bypassed backoff and made a new fetch
    expect(fetchCallCount).toBe(2)

    // On-demand fetch should still be blocked (new backoff started after 401)
    await posthog.getFeatureFlag('test-flag', 'user-2', { onlyEvaluateLocally: true })
    expect(fetchCallCount).toBe(2) // Still blocked
  })
})

describe('unresolvable flag warning', () => {
  let posthog: PostHog
  let warnSpy: vi.SpyInstance

  vi.useFakeTimers()

  beforeEach(() => {
    mockedFetch.mockClear()
    warnSpy = vi.spyOn(console, 'warn').mockImplementation()
  })

  afterEach(async () => {
    warnSpy.mockRestore()
    await posthog.shutdown()
  })

  it('emits warning when experience continuity flags are detected', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Normal Flag',
          key: 'normal-flag',
          active: true,
          ensure_experience_continuity: false,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
        {
          id: 2,
          name: 'Exp Cont Flag',
          key: 'exp-cont-flag',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('exp-cont-flag'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('experience continuity'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('incompatible with local evaluation'))
  })

  describe.each(['api', 'cache'] as const)('%s definitions', (source) => {
    it.each(['client', 'server', 'all', null, undefined] as const)(
      'scopes eager warnings to server-applicable flags with runtime %s',
      async (runtime) => {
        const flags = {
          flags: [
            {
              id: 1,
              name: 'Continuity flag',
              key: 'continuity-flag',
              active: true,
              deleted: false,
              rollout_percentage: null,
              experiment_set: [],
              evaluation_runtime: runtime,
              ensure_experience_continuity: true,
              filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
            },
            {
              id: 2,
              name: 'Unsupported flag',
              key: 'unsupported-flag',
              active: true,
              deleted: false,
              rollout_percentage: null,
              experiment_set: [],
              evaluation_runtime: runtime,
              ensure_experience_continuity: false,
              filters: { groups: [{ properties: [{ key: 'id', type: 'cohort' as const, value: 999 }] }] },
            },
            {
              id: 3,
              name: 'Normal client flag',
              key: 'normal-client-flag',
              active: true,
              deleted: false,
              rollout_percentage: null,
              experiment_set: [],
              evaluation_runtime: 'client' as const,
              ensure_experience_continuity: false,
              filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
            },
            {
              id: 4,
              name: 'Client-only continuity flag',
              key: 'client-only-continuity-flag',
              active: true,
              deleted: false,
              rollout_percentage: null,
              experiment_set: [],
              evaluation_runtime: 'client' as const,
              ensure_experience_continuity: true,
              filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
            },
          ],
          group_type_mapping: {},
          cohorts: {},
        }
        mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          ...(source === 'cache'
            ? {
                flagDefinitionCacheProvider: {
                  shouldFetchFlagDefinitions: () => false,
                  getFlagDefinitions: () => flags,
                  onFlagDefinitionsReceived: () => {},
                },
              }
            : {}),
          ...posthogImmediateResolveOptions,
        })

        await posthog.reloadFeatureFlags()
        await posthog.reloadFeatureFlags()

        if (runtime === 'client') {
          expect(warnSpy).not.toHaveBeenCalled()
        } else {
          expect(warnSpy).toHaveBeenCalledTimes(2)
          expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('reason: experience_continuity'))
          expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('reason: unsupported_definition'))
          for (const [message] of warnSpy.mock.calls) {
            expect(message).toContain('1 flag(s)')
            expect(message).not.toContain('client-only-continuity-flag')
          }
        }
        expect(posthog.getFeatureFlagEvaluationRuntime('continuity-flag')).toBe(runtime ?? 'all')
        expect(posthog.getFeatureFlagEvaluationRuntime('unsupported-flag')).toBe(runtime ?? 'all')
        const snapshot = await posthog.evaluateFlags('user', {
          flagKeys: ['normal-client-flag'],
          onlyEvaluateLocally: true,
        })
        expect(snapshot.getFlag('normal-client-flag', { sendFeatureFlagEvents: false })).toBe(true)
        expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
        if (source === 'cache') {
          expect(mockedFetch).not.toHaveBeenCalledWith(...anyLocalEvalCall)
        } else {
          expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
        }
      }
    )
  })

  it('warns again when a continuity flag returns to a server runtime', async () => {
    const flag = {
      id: 1,
      key: 'continuity-flag',
      active: true,
      evaluation_runtime: 'server' as 'client' | 'server',
      ensure_experience_continuity: true,
      filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: { flags: [flag] } }))
    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()
    expect(warnSpy).toHaveBeenCalledTimes(1)

    flag.evaluation_runtime = 'client'
    await posthog.reloadFeatureFlags()
    expect(warnSpy).toHaveBeenCalledTimes(1)

    flag.evaluation_runtime = 'server'
    await posthog.reloadFeatureFlags()
    expect(warnSpy).toHaveBeenCalledTimes(2)
  })

  it('does not emit warning when no experience continuity flags exist', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Normal Flag',
          key: 'normal-flag',
          active: true,
          ensure_experience_continuity: false,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('includes all experience continuity flag keys in warning', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Exp Cont Flag 1',
          key: 'exp-cont-flag-1',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
        {
          id: 2,
          name: 'Exp Cont Flag 2',
          key: 'exp-cont-flag-2',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('exp-cont-flag-1'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('exp-cont-flag-2'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('2 flag(s)'))
  })

  it('emits warning when strictLocalEvaluation is enabled', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Exp Cont Flag',
          key: 'exp-cont-flag',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    // The flag is never resolved in local-only mode either, so the warning still applies.
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('exp-cont-flag'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('experience_continuity'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('left unresolved'))
  })

  it('warns once per flag until its definition changes', async () => {
    const continuityFlag = {
      id: 1,
      name: 'Exp Cont Flag',
      key: 'exp-cont-flag',
      active: true,
      ensure_experience_continuity: true,
      filters: {
        groups: [{ properties: [], rollout_percentage: 100 }],
      },
    }
    let flags: any = { flags: [continuityFlag] }
    mockedFetch.mockImplementation((url) => apiImplementation({ localFlags: flags })(url))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()
    await posthog.reloadFeatureFlags()
    await posthog.reloadFeatureFlags()

    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('exp-cont-flag'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('experience_continuity'))

    const halfRolloutFlag = { ...continuityFlag, filters: { groups: [{ properties: [], rollout_percentage: 50 }] } }
    flags = { flags: [halfRolloutFlag] }
    await posthog.reloadFeatureFlags()

    expect(warnSpy).toHaveBeenCalledTimes(2)

    flags = { flags: [{ ...halfRolloutFlag, active: false }] }
    await posthog.reloadFeatureFlags()
    flags = { flags: [halfRolloutFlag] }
    await posthog.reloadFeatureFlags()

    expect(warnSpy).toHaveBeenCalledTimes(3)
  })

  it('does not warn about inactive experience continuity flags', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Exp Cont Flag',
          key: 'exp-cont-flag',
          active: false,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('does not warn about continuity flags excluded by evaluation context', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Included Continuity Flag',
          key: 'included-cont-flag',
          active: true,
          ensure_experience_continuity: true,
          evaluation_contexts: ['backend'],
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
        {
          id: 2,
          name: 'Excluded Continuity Flag',
          key: 'excluded-cont-flag',
          active: true,
          ensure_experience_continuity: true,
          evaluation_contexts: ['frontend'],
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationContexts: ['backend'],
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    // Only the kept flag is evaluated locally, so only it should appear in the warning.
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('included-cont-flag'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('1 flag(s)'))
    // The context-excluded flag never takes the server-fallback path here, so it must not be named.
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('excluded-cont-flag'))
  })

  it('warns once about flags whose definition local evaluation does not support', async () => {
    const flag = (
      key: string,
      properties: Record<string, any>[],
      extra: Record<string, any> = {}
    ): Record<string, any> => ({
      id: 1,
      name: key,
      key,
      active: true,
      filters: { groups: [{ properties, rollout_percentage: 100 }] },
      ...extra,
    })
    const dependsOn = (dependencyChain: string[]): Record<string, any>[] => [
      { key: 'dep', type: 'flag', value: true, operator: 'flag_evaluates_to', dependency_chain: dependencyChain },
    ]
    const flags = {
      flags: [
        flag('static-cohort-flag', [{ key: 'id', type: 'cohort', value: 999 }]),
        flag('nested-static-cohort-flag', [{ key: 'id', type: 'cohort', value: 1 }]),
        flag('missing-dependency-flag', dependsOn(['gone'])),
        flag('circular-dependency-flag', dependsOn([])),
        flag('unknown-group-flag', [], { filters: { aggregation_group_type_index: 9, groups: [] } }),
        flag('unknown-operator-flag', [{ key: 'plan', type: 'person', value: 'pro', operator: 'not_a_real_operator' }]),
        flag('invalid-semver-flag', [{ key: 'version', type: 'person', value: 'x.y', operator: 'semver_gt' }]),
        flag('local-cohort-flag', [{ key: 'id', type: 'cohort', value: 2 }]),
        flag('frontend-only-flag', [], { evaluation_contexts: ['frontend'] }),
        flag('filtered-dependency-flag', dependsOn(['frontend-only-flag'])),
      ],
      cohorts: {
        '1': { type: 'AND', values: [{ key: 'id', type: 'cohort', value: 999 }] },
        '2': { type: 'AND', values: [{ key: 'plan', type: 'person', value: 'pro', operator: 'exact' }] },
      },
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      evaluationContexts: ['backend'],
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()
    await posthog.reloadFeatureFlags()

    expect(warnSpy).toHaveBeenCalledTimes(1)
    const [message] = warnSpy.mock.calls[0]
    expect(message).toContain('reason: unsupported_definition')
    expect(message).toContain(
      ': static-cohort-flag, nested-static-cohort-flag, missing-dependency-flag, circular-dependency-flag, ' +
        'unknown-group-flag, unknown-operator-flag, invalid-semver-flag. '
    )
  })
})

describe('strictLocalEvaluation option', () => {
  let posthog: PostHog
  let warnSpy: vi.SpyInstance

  vi.useFakeTimers()

  beforeEach(() => {
    mockedFetch.mockClear()
    warnSpy = vi.spyOn(console, 'warn').mockImplementation()
  })

  afterEach(async () => {
    warnSpy.mockRestore()
    await posthog.shutdown()
  })

  it('prevents server fallback for flags that cannot be evaluated locally', async () => {
    // Set up local flags that include an experience continuity flag
    const localFlags = {
      flags: [
        {
          id: 1,
          name: 'Exp Cont Flag',
          key: 'exp-cont-flag',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }
    mockedFetch.mockImplementation(apiImplementation({ localFlags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()

    // Reset mock to track decide calls
    mockedFetch.mockClear()

    // This flag has experience continuity enabled, so local evaluation will throw InconclusiveMatchError
    // With strictLocalEvaluation: true, it should return undefined without calling the server
    const result = await posthog.getFeatureFlag('exp-cont-flag', 'user-123')

    expect(result).toBeUndefined()

    // Should NOT have made a /flags call (server fallback prevented)
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('allows per-call override of strictLocalEvaluation', async () => {
    const localFlags = {
      flags: [
        {
          id: 1,
          name: 'Exp Cont Flag',
          key: 'exp-cont-flag',
          active: true,
          ensure_experience_continuity: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }

    // Mock for both local flags and decide endpoint
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags,
        decideFlags: { 'exp-cont-flag': true },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      strictLocalEvaluation: true,
      ...posthogImmediateResolveOptions,
    })

    await vi.runOnlyPendingTimersAsync()
    mockedFetch.mockClear()

    // Override per-call to allow server fallback
    const result = await posthog.getFeatureFlag('exp-cont-flag', 'user-123', {
      onlyEvaluateLocally: false,
    })

    // Should have made a /flags call since we explicitly set onlyEvaluateLocally: false
    expect(mockedFetch).toHaveBeenCalledWith(...anyFlagsCall)
    expect(result).toBe(true)
  })

  it('includes local evaluation timestamps functionality', async () => {
    const flags = {
      flags: [
        {
          id: 42,
          name: 'Simple Flag',
          key: 'simple-flag',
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

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    // Wait for flags to load
    await vi.runOnlyPendingTimersAsync()

    // Verify flag definitions loaded timestamp is available
    const flagDefinitionsLoadedAt = posthog.featureFlagsPoller?.getFlagDefinitionsLoadedAt()
    expect(flagDefinitionsLoadedAt).toBeDefined()
    expect(typeof flagDefinitionsLoadedAt).toBe('number')
    expect(flagDefinitionsLoadedAt).toBeGreaterThan(0)

    // Test that locally evaluated flags include evaluation timestamps
    const capturedEvents: any[] = []
    posthog.capture = vi.fn().mockImplementation((event) => {
      capturedEvents.push(event)
    })

    // Call getFeatureFlag which should trigger local evaluation and send a $feature_flag_called event
    const beforeCall = Date.now()
    const result = await posthog.getFeatureFlag('simple-flag', 'user-123')
    const afterCall = Date.now()

    expect(result).toBe(true)
    expect(capturedEvents).toHaveLength(1)

    const event = capturedEvents[0]
    expect(event.event).toBe('$feature_flag_called')
    expect(event.properties.locally_evaluated).toBe(true)
    expect(event.properties.$feature_flag_definitions_loaded_at).toBe(flagDefinitionsLoadedAt)
    expect(event.properties.$feature_flag_evaluated_at).toBeGreaterThanOrEqual(beforeCall)
    expect(event.properties.$feature_flag_evaluated_at).toBeLessThanOrEqual(afterCall)
  })

  it('updates flag definitions loaded timestamp after a successful reload', async () => {
    const flags = {
      flags: [
        {
          id: 1,
          name: 'Test Flag',
          key: 'test-flag',
          active: true,
          filters: {
            groups: [{ properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    }

    mockedFetch.mockImplementation(apiImplementation({ localFlags: flags }))

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    await posthog.reloadFeatureFlags()

    // Check that flag definitions loaded timestamp is available
    const flagDefinitionsLoadedAt = posthog.featureFlagsPoller?.getFlagDefinitionsLoadedAt()
    expect(flagDefinitionsLoadedAt).toBeDefined()
    expect(typeof flagDefinitionsLoadedAt).toBe('number')
    expect(flagDefinitionsLoadedAt).toBeGreaterThan(0)

    const originalTime = Date.now()
    const reloadedAt = originalTime + 1000
    try {
      vi.setSystemTime(reloadedAt)
      await posthog.reloadFeatureFlags()
      expect(posthog.featureFlagsPoller?.getFlagDefinitionsLoadedAt()).toBe(reloadedAt)
    } finally {
      vi.setSystemTime(originalTime)
    }
  })
})

describe('mixed targeting local evaluation', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  afterEach(async () => {
    await posthog.shutdown()
  })

  const mixedFlag = {
    id: 1,
    name: 'Mixed Flag',
    key: 'mixed-flag',
    active: true,
    filters: {
      aggregation_group_type_index: null,
      groups: [
        {
          aggregation_group_type_index: 0,
          properties: [{ key: 'plan', operator: 'exact', value: ['enterprise'], type: 'group', group_type_index: 0 }],
          rollout_percentage: 100,
        },
        {
          aggregation_group_type_index: null,
          properties: [{ key: 'email', operator: 'exact', value: ['test@example.com'], type: 'person' }],
          rollout_percentage: 100,
        },
      ],
    },
  }

  const mixedFlagLocalResponse = {
    flags: [mixedFlag],
    group_type_mapping: { '0': 'company' },
  }

  const onlyGroupFlag = {
    ...mixedFlag,
    key: 'only-group-flag',
    filters: {
      aggregation_group_type_index: null,
      groups: [
        {
          aggregation_group_type_index: 0,
          properties: [{ key: 'plan', operator: 'exact', value: ['enterprise'], type: 'group', group_type_index: 0 }],
          rollout_percentage: 100,
        },
      ],
    },
  }

  it.each([
    {
      name: 'person condition matches when no groups passed',
      flagKey: 'mixed-flag',
      distinctId: 'user-1',
      options: { personProperties: { email: 'test@example.com' } },
      expected: true,
    },
    {
      name: 'group condition matches when group props match',
      flagKey: 'mixed-flag',
      distinctId: 'user-2',
      options: {
        groups: { company: 'acme' },
        groupProperties: { company: { plan: 'enterprise' } },
        personProperties: { email: 'nope@example.com' },
      },
      expected: true,
    },
    {
      name: 'no match when both person and group fail',
      flagKey: 'mixed-flag',
      distinctId: 'user-3',
      options: {
        groups: { company: 'acme' },
        groupProperties: { company: { plan: 'free' } },
        personProperties: { email: 'nope@example.com' },
      },
      expected: false,
    },
    {
      name: 'only group conditions, no groups passed: returns false without /flags fallback',
      flagKey: 'only-group-flag',
      distinctId: 'user-1',
      options: {},
      expected: false,
      localFlags: { flags: [onlyGroupFlag], group_type_mapping: { '0': 'company' } },
      decideFlags: { 'only-group-flag': 'server-fallback' },
    },
  ])('$name', async ({ flagKey, distinctId, options, expected, localFlags, decideFlags }) => {
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: localFlags ?? mixedFlagLocalResponse,
        decideFlags,
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getFeatureFlag(flagKey, distinctId, options)).toEqual(expected)
    // No fallback to /flags — mixed targeting must resolve locally.
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })

  it('rollout uses group bucketing for group conditions and distinct_id for person conditions', async () => {
    const flag = {
      id: 1,
      name: 'Rollout Flag',
      key: 'rollout-flag',
      active: true,
      filters: {
        aggregation_group_type_index: null,
        groups: [
          {
            aggregation_group_type_index: 0,
            properties: [{ key: 'target', operator: 'exact', value: 'group', type: 'group', group_type_index: 0 }],
            rollout_percentage: 50,
          },
          {
            aggregation_group_type_index: null,
            properties: [{ key: 'target', operator: 'exact', value: 'person', type: 'person' }],
            rollout_percentage: 50,
          },
        ],
      },
    }
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: { flags: [flag], group_type_mapping: { '0': 'company' } },
      })
    )

    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      ...posthogImmediateResolveOptions,
    })

    for (const [distinctId, groupKey, groupExpected, personExpected] of [
      ['user-0', 'user-1', true, false],
      ['user-1', 'user-0', false, true],
    ] as const) {
      expect(
        await posthog.getFeatureFlag('rollout-flag', distinctId, {
          groups: { company: groupKey },
          groupProperties: { company: { target: 'group' } },
          personProperties: { target: 'neither' },
        })
      ).toBe(groupExpected)
      expect(
        await posthog.getFeatureFlag('rollout-flag', distinctId, {
          groups: { company: groupKey },
          groupProperties: { company: { target: 'neither' } },
          personProperties: { target: 'person' },
        })
      ).toBe(personExpected)
    }
    expect(mockedFetch).not.toHaveBeenCalledWith(...anyFlagsCall)
  })
})
