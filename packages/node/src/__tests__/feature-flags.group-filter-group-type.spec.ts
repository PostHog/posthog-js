import { PostHog } from '@/entrypoints/index.node'
import { anyFlagsCall, apiImplementation } from './utils'

const mockedFetch = vi.spyOn(globalThis, 'fetch')

const groupTypeMapping = { '0': 'organization', '1': 'project' }

function tierFilter(operator: string, value: unknown, groupTypeIndex?: number): object {
  return {
    key: 'tier',
    type: 'group',
    operator,
    value,
    ...(groupTypeIndex === undefined ? {} : { group_type_index: groupTypeIndex }),
  }
}

function flagWith(filter: object, extra: object = {}): object {
  return {
    id: 1,
    key: 'flag',
    active: true,
    filters: { groups: [{ properties: [filter], rollout_percentage: 100 }], ...extra },
  }
}

function flagsRequests(): any[] {
  return mockedFetch.mock.calls.filter(([url]) => url === anyFlagsCall[0])
}

describe('group filters read the group type they name', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  function setup(flag: object, mapping: Record<string, string> = groupTypeMapping): void {
    mockedFetch.mockImplementation(
      apiImplementation({
        localFlags: { flags: [flag], group_type_mapping: mapping },
        decideFlags: { flag: 'remote' },
      })
    )
    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetchRetryCount: 0,
      disableCompression: true,
    })
  }

  afterEach(async () => {
    try {
      await posthog.shutdown()
    } finally {
      mockedFetch.mockReset()
    }
  })

  describe('a group filter of another group type in a group flag', () => {
    it.each<[string, string, unknown, object, boolean]>([
      [
        'a listed key of that group type',
        'is_not_set',
        null,
        {
          groups: { organization: 'acme', project: 'web' },
          groupPropertyKeysKnownAbsent: { project: ['tier'] },
        },
        true,
      ],
      [
        "that group type's properties",
        'exact',
        'pro',
        { groups: { organization: 'acme', project: 'web' }, groupProperties: { project: { tier: 'pro' } } },
        true,
      ],
      ['no key for that group type (is_not_set)', 'is_not_set', null, { groups: { organization: 'acme' } }, true],
      ['no key for that group type (exact)', 'exact', 'enterprise', { groups: { organization: 'acme' } }, false],
      [
        'properties without a key for that group type',
        'exact',
        'pro',
        { groups: { organization: 'acme' }, groupProperties: { project: { tier: 'pro' } } },
        true,
      ],
    ])('resolves from %s', async (_name, operator, value, options, expected) => {
      setup(flagWith(tierFilter(operator, value, 1), { aggregation_group_type_index: 0 }))

      const result = await posthog.evaluateFlags('user', {
        flagKeys: ['flag'],
        onlyEvaluateLocally: true,
        ...options,
        groupProperties: { organization: { tier: 'enterprise' }, ...(options as any).groupProperties },
      })
      expect(result.getFlag('flag')).toBe(expected)
      expect(result.unresolvedFlags).toEqual({})
      expect(flagsRequests()).toHaveLength(0)
    })

    it('is inconclusive with a key and neither properties nor a listing for that group type', async () => {
      setup(flagWith(tierFilter('is_not_set', null, 1), { aggregation_group_type_index: 0 }))

      const result = await posthog.evaluateFlags('user', {
        flagKeys: ['flag'],
        onlyEvaluateLocally: true,
        groups: { organization: 'acme', project: 'web' },
      })
      expect(result.unresolvedFlags).toEqual({ flag: 'missing_context' })
    })
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
  ])('reads %s group properties of another group type as none', async (_name, projectProperties) => {
    setup(flagWith(tierFilter('is_not_set', null, 1), { aggregation_group_type_index: 0 }))

    expect(
      await posthog.getFeatureFlag('flag', 'user', {
        groups: { organization: 'acme' },
        groupProperties: { organization: { tier: 'enterprise' }, project: projectProperties as any },
      })
    ).toBe(true)
    expect(flagsRequests()).toHaveLength(0)
  })

  describe('a group filter with an unmapped group type index in a person flag', () => {
    it.each<[string, string, unknown, object, boolean]>([
      ['a usable group key', 'is_not_set', null, { groups: { organization: 'acme' } }, false],
      ['no group context (is_not_set)', 'is_not_set', null, {}, true],
      ['no group context (exact)', 'exact', 'enterprise', {}, false],
      [
        'group properties without group keys',
        'is_not_set',
        null,
        { groupProperties: { organization: { tier: 'enterprise' } } },
        false,
      ],
      [
        'a group key that JSON turns into text, beside an empty `$group_key`',
        'is_not_set',
        null,
        { groups: { organization: { toJSON: () => 'acme' } }, groupProperties: { organization: { $group_key: '' } } },
        false,
      ],
      [
        'a `$group_key` property that JSON turns into text',
        'is_not_set',
        null,
        { groupProperties: { organization: { $group_key: { toJSON: () => 'acme' } } } },
        false,
      ],
      ['an empty-string group key', 'is_not_set', null, { groups: { organization: '' } }, true],
      [
        'only group properties that JSON leaves out',
        'is_not_set',
        null,
        { groupProperties: { organization: { tier: undefined, plan: () => 'pro', size: Symbol('large') } } },
        true,
      ],
    ])('resolves with %s', async (_name, operator, value, options, expected) => {
      setup(flagWith(tierFilter(operator, value, 7)))

      const result = await posthog.evaluateFlags('user', {
        flagKeys: ['flag'],
        onlyEvaluateLocally: true,
        ...options,
      })
      expect(result.getFlag('flag')).toBe(expected)
      expect(result.unresolvedFlags).toEqual({})
      expect(flagsRequests()).toHaveLength(0)
    })
  })

  describe('a group filter without a group type index in a person condition', () => {
    it.each([
      ['supplied values', { personProperties: { tier: 'enterprise' } }],
      [
        'known-absent keys',
        { personPropertyKeysKnownAbsent: ['tier'], groupPropertyKeysKnownAbsent: { organization: ['tier'] } },
      ],
    ])('is unsupported_definition with %s', async (_name, options) => {
      setup(flagWith(tierFilter('is_not_set', null)))

      const result = await posthog.evaluateFlags('user', {
        flagKeys: ['flag'],
        onlyEvaluateLocally: true,
        groups: { organization: 'acme' },
        groupProperties: { organization: { tier: 'enterprise' } },
        ...options,
      })
      expect(result.unresolvedFlags).toEqual({ flag: 'unsupported_definition' })
    })

    it('falls back to /flags', async () => {
      setup(flagWith(tierFilter('exact', 'enterprise')))

      expect(
        await posthog.getFeatureFlag('flag', 'user', {
          personProperties: { tier: 'enterprise' },
          groups: { organization: 'acme' },
          groupProperties: { organization: { tier: 'enterprise' } },
        })
      ).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
    })
  })
})
