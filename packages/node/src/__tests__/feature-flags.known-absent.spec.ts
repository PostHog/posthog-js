import { PostHog } from '@/entrypoints/index.node'
import { anyFlagsCall, apiImplementation, sentEvents } from './utils'

const mockedFetch = vi.spyOn(globalThis, 'fetch')

function flag(key: string, properties: object[], extra: object = {}): object {
  return {
    id: 1,
    key,
    active: true,
    filters: { groups: [{ properties, rollout_percentage: 100 }], ...extra },
  }
}

function personFilter(operator: string, value: unknown = 'pro', key = 'plan'): object {
  return { key, type: 'person', operator, value }
}

function flagsRequests(): any[] {
  return mockedFetch.mock.calls
    .filter(([url]) => url === anyFlagsCall[0])
    .map(([, init]) => JSON.parse(init!.body as string))
}

describe('known-absent property keys', () => {
  let posthog: PostHog

  vi.useFakeTimers()

  function setup(localFlags: object, decideFlags: object = {}): void {
    mockedFetch.mockImplementation(apiImplementation({ localFlags, decideFlags }))
    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetchRetryCount: 0,
      disableCompression: true,
    })
  }

  afterEach(async () => {
    try {
      // Shutdown flushes queued events, so the fetch mock must still be in place.
      await posthog.shutdown()
    } finally {
      mockedFetch.mockReset()
    }
  })

  it.each([
    ['is_not_set', true],
    ['is_set', false],
    ['exact', false],
    ['is_not', true],
    ['icontains', false],
    ['not_icontains', true],
    ['starts_with', false],
    ['not_starts_with', true],
    ['ends_with', false],
    ['not_ends_with', true],
    ['regex', false],
    ['not_regex', true],
    ['gt', false],
    ['semver_neq', false],
    ['is_date_before', false],
  ])('resolves %s on a listed person key locally to %s', async (operator, expected) => {
    const value =
      operator === 'gt'
        ? '10'
        : operator.startsWith('semver')
          ? '1.2.3'
          : operator.startsWith('is_date')
            ? '2025-01-01T10:00:00Z'
            : 'pro'
    setup({ flags: [flag('flag', [personFilter(operator, value)])] })

    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe(expected)
    expect(flagsRequests()).toHaveLength(0)
  })

  it.each([
    ['not_regex', '[', true],
    ['regex', '[', false],
    ['not_regex', '\\p{L}', true],
    ['regex', '\\p{L}', false],
    ['gt', 'not-a-number', false],
    ['lte', 'not-a-number', false],
    ['semver_eq', 'not-a-version', false],
    ['semver_caret', 'not-a-version', false],
    ['is_date_after', 'not-a-date', false],
  ])('resolves %s with unusable value %j on a listed key locally to %s', async (operator, value, expected) => {
    setup({ flags: [flag('flag', [personFilter(operator, value)])] }, { flag: 'remote' })

    const result = await posthog.evaluateFlags('user', {
      flagKeys: ['flag'],
      onlyEvaluateLocally: true,
      personPropertyKeysKnownAbsent: ['plan'],
    })
    expect(result.getFlag('flag')).toBe(expected)
    expect(result.unresolvedFlags).toEqual({})
    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe(expected)
    expect(flagsRequests()).toHaveLength(0)
  })

  it('treats a listed key as absent even when a value is supplied', async () => {
    setup({ flags: [flag('flag', [personFilter('is_not_set', null)])] })

    const options = { personProperties: { plan: 'pro' }, personPropertyKeysKnownAbsent: ['plan'] }
    expect(await posthog.getFeatureFlag('flag', 'user', options)).toBe(true)
    expect(flagsRequests()).toHaveLength(0)
  })

  it('overrides the distinct_id the SDK adds to person properties', async () => {
    setup({ flags: [flag('flag', [personFilter('is_not_set', null, 'distinct_id')])] })

    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['distinct_id'] })).toBe(true)
  })

  it('leaves an omitted key that is not listed inconclusive', async () => {
    setup({ flags: [flag('flag', [personFilter('is_not_set', null)])] }, { flag: 'remote' })

    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['region'] })).toBe('remote')
    expect(flagsRequests()).toHaveLength(1)
  })

  it('ignores listed person-metadata keys', async () => {
    const metadataKey = '__posthog_person_metadata__created_at'
    setup({ flags: [flag('flag', [personFilter('is_not_set', null, metadataKey)])] }, { flag: 'remote' })

    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: [metadataKey] })).toBe(
      'remote'
    )
    expect(flagsRequests()).toHaveLength(1)
    expect(flagsRequests()[0].person_property_keys_known_absent).toEqual([metadataKey])
  })

  it.each(['not_icontains_multi', 'not_between'])(
    'still falls back for an unsupported %s on a listed key',
    async (operator) => {
      setup({ flags: [flag('flag', [personFilter(operator, ['pro'])])] }, { flag: 'remote' })

      expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe('remote')
      expect(flagsRequests()[0].person_property_keys_known_absent).toEqual(['plan'])
    }
  )

  describe('group keys', () => {
    const groupFlags = {
      flags: [
        flag('org-flag', [{ key: 'tier', type: 'group', group_type_index: 0, operator: 'is_not_set', value: null }], {
          aggregation_group_type_index: 0,
        }),
      ],
      group_type_mapping: { '0': 'organization', '1': 'project' },
    }

    it('override the $group_key the SDK adds to group properties', async () => {
      setup({
        flags: [
          flag(
            'group-key-flag',
            [{ key: '$group_key', type: 'group', group_type_index: 0, operator: 'is_not_set', value: null }],
            { aggregation_group_type_index: 0 }
          ),
        ],
        group_type_mapping: { '0': 'organization' },
      })

      const groups = { organization: 'acme' }
      expect(await posthog.getFeatureFlag('group-key-flag', 'user', { groups })).toBe(false)
      expect(
        await posthog.getFeatureFlag('group-key-flag', 'user', {
          groups,
          groupPropertyKeysKnownAbsent: { organization: ['$group_key'] },
        })
      ).toBe(true)
      expect(flagsRequests()).toHaveLength(0)
    })

    it('apply to their own group type, overriding supplied values', async () => {
      setup(groupFlags)

      expect(
        await posthog.getFeatureFlag('org-flag', 'user', {
          groups: { organization: 'acme' },
          groupProperties: { organization: { tier: 'gold' } },
          groupPropertyKeysKnownAbsent: { organization: ['tier'] },
        })
      ).toBe(true)
      expect(flagsRequests()).toHaveLength(0)
    })

    it('do not apply to another group type and are sent on fallback', async () => {
      setup(groupFlags, { 'org-flag': 'remote' })

      expect(
        await posthog.getFeatureFlag('org-flag', 'user', {
          groups: { organization: 'acme' },
          groupPropertyKeysKnownAbsent: { project: ['tier'] },
        })
      ).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
      expect(flagsRequests()[0].group_property_keys_known_absent).toEqual({ project: ['tier'] })
      expect(flagsRequests()[0]).not.toHaveProperty('person_property_keys_known_absent')
    })

    it('do not find an entry for a group type named like an Object.prototype member', async () => {
      setup({
        flags: [
          flag('org-flag', [{ key: 'tier', type: 'group', group_type_index: 0, operator: 'exact', value: 'gold' }], {
            aggregation_group_type_index: 0,
          }),
        ],
        group_type_mapping: { '0': 'constructor' },
      })

      expect(
        await posthog.getFeatureFlag('org-flag', 'user', {
          groups: { constructor: 'acme' },
          groupProperties: { constructor: { tier: 'gold' } },
          groupPropertyKeysKnownAbsent: {},
        })
      ).toBe(true)
      expect(flagsRequests()).toHaveLength(0)
    })

    it.each([
      ['a group flag', { aggregation_group_type_index: 0 }, {}],
      ['a mixed group condition', {}, { aggregation_group_type_index: 0 }],
    ])(
      'do not apply to a person leaf of a dynamic cohort in %s, which reads the person',
      async (_name, flagExtra, conditionExtra) => {
        setup(
          {
            flags: [
              {
                id: 1,
                key: 'cohort-flag',
                active: true,
                filters: {
                  groups: [
                    {
                      properties: [{ key: 'id', type: 'cohort', value: 'c1', operator: 'in' }],
                      rollout_percentage: 100,
                      ...conditionExtra,
                    },
                  ],
                  ...flagExtra,
                },
              },
            ],
            cohorts: { c1: { type: 'AND', values: [personFilter('is_not_set', null)] } },
            group_type_mapping: { '0': 'organization' },
          },
          { 'cohort-flag': 'remote' }
        )

        const options = {
          groups: { organization: 'acme' },
          personProperties: { plan: 'pro' },
          groupProperties: { organization: {} },
        }
        // The person leaf reads the person's plan, so the organization's listing does not make it
        // match, and the person's listing does.
        for (const [listing, expected] of [
          [{ groupPropertyKeysKnownAbsent: { organization: ['plan'] } }, false],
          [{ personPropertyKeysKnownAbsent: ['plan'] }, true],
        ] as const) {
          expect(await posthog.getFeatureFlag('cohort-flag', 'user', { ...options, ...listing })).toBe(expected)
        }
        expect(flagsRequests()).toHaveLength(0)
      }
    )

    it('apply in mixed group conditions of a person flag', async () => {
      setup({
        flags: [
          {
            id: 1,
            key: 'mixed',
            active: true,
            filters: {
              groups: [
                {
                  properties: [
                    {
                      key: 'tier',
                      type: 'group',
                      group_type_index: 0,
                      operator: 'is_not',
                      value: 'gold',
                    },
                  ],
                  rollout_percentage: 100,
                  aggregation_group_type_index: 0,
                },
              ],
            },
          },
        ],
        group_type_mapping: { '0': 'organization' },
      })

      expect(
        await posthog.getFeatureFlag('mixed', 'user', {
          groups: { organization: 'acme' },
          groupProperties: { organization: { tier: 'gold' } },
          groupPropertyKeysKnownAbsent: { organization: ['tier'] },
        })
      ).toBe(true)
    })

    describe.each([
      ['a group flag', { aggregation_group_type_index: 0 }, {}],
      ['a mixed group condition', {}, { aggregation_group_type_index: 0 }],
    ])('apply to a group filter without group_type_index in %s', (_name, flagExtra, conditionExtra) => {
      it.each([
        ['exact', 'enterprise', false],
        ['is_not_set', null, true],
      ])('resolving %s locally to %s', async (operator, value, expected) => {
        setup(
          {
            flags: [
              {
                id: 1,
                key: 'legacy-tier',
                active: true,
                filters: {
                  groups: [
                    {
                      properties: [{ key: 'tier', type: 'group', operator, value }],
                      rollout_percentage: 100,
                      ...conditionExtra,
                    },
                  ],
                  ...flagExtra,
                },
              },
            ],
            group_type_mapping: { '0': 'organization', '1': 'project' },
          },
          { 'legacy-tier': 'remote' }
        )

        const result = await posthog.evaluateFlags('user', {
          flagKeys: ['legacy-tier'],
          onlyEvaluateLocally: true,
          groups: { organization: 'acme' },
          groupProperties: { organization: { tier: 'enterprise' } },
          groupPropertyKeysKnownAbsent: { organization: ['tier'] },
        })
        expect(result.getFlag('legacy-tier')).toBe(expected)
        expect(result.unresolvedFlags).toEqual({})
        expect(flagsRequests()).toHaveLength(0)
      })

      it('but not keys listed for another group type', async () => {
        setup({
          flags: [
            {
              id: 1,
              key: 'legacy-tier',
              active: true,
              filters: {
                groups: [
                  {
                    properties: [{ key: 'tier', type: 'group', operator: 'exact', value: 'enterprise' }],
                    rollout_percentage: 100,
                    ...conditionExtra,
                  },
                ],
                ...flagExtra,
              },
            },
          ],
          group_type_mapping: { '0': 'organization', '1': 'project' },
        })

        expect(
          await posthog.getFeatureFlag('legacy-tier', 'user', {
            groups: { organization: 'acme' },
            groupProperties: { organization: { tier: 'enterprise' } },
            groupPropertyKeysKnownAbsent: { project: ['tier'] },
          })
        ).toBe(true)
        expect(flagsRequests()).toHaveLength(0)
      })
    })
  })

  it.each([
    ['is_not', 'omitted'],
    ['is_not', 'null'],
    ['exact', 'null'],
    ['gt', 'null'],
  ])('leaves %s with a condition value that is %s on a listed key inconclusive', async (operator, valueCase) => {
    const filter: Record<string, unknown> = { key: 'plan', type: 'person', operator }
    if (valueCase === 'null') {
      filter.value = null
    }
    setup({ flags: [flag('flag', [filter])] }, { flag: 'remote' })

    const result = await posthog.evaluateFlags('user', {
      flagKeys: ['flag'],
      onlyEvaluateLocally: true,
      personPropertyKeysKnownAbsent: ['plan'],
    })
    expect(result.getFlag('flag')).toBeUndefined()
    expect(result.unresolvedFlags).toEqual({ flag: 'unsupported_definition' })
    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe('remote')
    expect(flagsRequests()).toHaveLength(1)
    expect(flagsRequests()[0].person_property_keys_known_absent).toEqual(['plan'])
  })

  it.each([
    ['is_not_set', true],
    ['is_set', false],
  ])('resolves %s with a null condition value on a listed key locally to %s', async (operator, expected) => {
    setup({ flags: [flag('flag', [personFilter(operator, null)])] })

    expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe(expected)
    expect(flagsRequests()).toHaveLength(0)
  })

  it('applies to dynamic cohort leaves before negation', async () => {
    setup({
      flags: [flag('cohort-flag', [{ key: 'id', type: 'cohort', value: 'c1', operator: 'in' }])],
      cohorts: {
        c1: { type: 'AND', values: [{ ...personFilter('is_set', null), negation: true }] },
      },
    })

    expect(await posthog.getFeatureFlag('cohort-flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe(true)
    expect(flagsRequests()).toHaveLength(0)
  })

  it.each([false, true])(
    'still falls back for an unsupported not_between in a dynamic cohort leaf on a listed key (negation: %s)',
    async (negation) => {
      setup(
        {
          flags: [flag('cohort-flag', [{ key: 'id', type: 'cohort', value: 'c1', operator: 'in' }])],
          cohorts: {
            c1: { type: 'AND', values: [{ ...personFilter('not_between', [1, 2]), negation }] },
          },
        },
        { 'cohort-flag': 'remote' }
      )

      const result = await posthog.evaluateFlags('user', {
        flagKeys: ['cohort-flag'],
        onlyEvaluateLocally: true,
        personPropertyKeysKnownAbsent: ['plan'],
      })
      expect(result.getFlag('cohort-flag')).toBeUndefined()
      expect(result.unresolvedFlags).toEqual({ 'cohort-flag': 'unsupported_definition' })
      expect(await posthog.getFeatureFlag('cohort-flag', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe(
        'remote'
      )
      expect(flagsRequests()).toHaveLength(1)
      expect(flagsRequests()[0].person_property_keys_known_absent).toEqual(['plan'])
    }
  )

  it('applies to flag dependencies', async () => {
    setup({
      flags: [
        flag('base', [personFilter('is_not_set', null)]),
        flag('dependent', [
          {
            key: 'base',
            type: 'flag',
            value: true,
            operator: 'flag_evaluates_to',
            dependency_chain: ['base'],
          },
        ]),
      ],
    })

    expect(await posthog.getFeatureFlag('dependent', 'user', { personPropertyKeysKnownAbsent: ['plan'] })).toBe(true)
    expect(flagsRequests()).toHaveLength(0)
  })

  describe('flag dependencies evaluate the referenced flag in its own context', () => {
    const dependsOn = (parent: string): object => ({
      key: parent,
      type: 'flag',
      value: true,
      operator: 'flag_evaluates_to',
      dependency_chain: [parent],
    })
    const orgParent = (rolloutPercentage = 100): object => ({
      id: 1,
      key: 'org-parent',
      active: true,
      filters: {
        aggregation_group_type_index: 0,
        groups: [
          {
            properties: [{ key: 'region', type: 'group', group_type_index: 0, operator: 'exact', value: 'us' }],
            rollout_percentage: rolloutPercentage,
          },
        ],
      },
    })
    const personChild = { ...flag('person-child', [dependsOn('org-parent')]), id: 2 }

    async function evaluateLocally(distinctId: string, options: object): Promise<any> {
      return posthog.evaluateFlags(distinctId, {
        flagKeys: ['org-parent', 'person-child', 'person-parent', 'org-child'],
        onlyEvaluateLocally: true,
        ...options,
      })
    }

    it('a person flag depending on a group flag reads the group properties', async () => {
      setup(
        { flags: [orgParent(), personChild], group_type_mapping: { '0': 'organization' } },
        { 'org-parent': 'remote', 'person-child': 'remote' }
      )

      const options = {
        groups: { organization: 'acme' },
        personProperties: { region: 'us' },
        groupProperties: { organization: { region: 'eu' } },
      }
      const result = await evaluateLocally('user', options)
      expect(result.getFlag('org-parent')).toBe(false)
      expect(result.getFlag('person-child')).toBe(false)
      expect(result.unresolvedFlags).toEqual({})
      expect(await posthog.getFeatureFlag('person-child', 'user', options)).toBe(false)
      expect(flagsRequests()).toHaveLength(0)
    })

    it('a group flag dependency without its group resolves to false without fallback', async () => {
      setup(
        { flags: [orgParent(), personChild], group_type_mapping: { '0': 'organization' } },
        { 'org-parent': 'remote', 'person-child': 'remote' }
      )

      const options = {
        personProperties: { region: 'us' },
        groupPropertyKeysKnownAbsent: { organization: ['tier'] },
      }
      const result = await evaluateLocally('user', options)
      expect(result.getFlag('org-parent')).toBe(false)
      expect(result.getFlag('person-child')).toBe(false)
      expect(result.unresolvedFlags).toEqual({})
      expect(await posthog.getFeatureFlag('person-child', 'user', options)).toBe(false)
      expect(flagsRequests()).toHaveLength(0)
    })

    it.each([
      // 'org-parent.acme' hashes into a 50% rollout and 'org-parent.beta' does not.
      ['acme', 'beta', true],
      ['beta', 'acme', false],
    ])(
      'a group flag dependency buckets by the group key %s, not the distinct id %s',
      async (groupKey, distinctId, expected) => {
        setup({ flags: [orgParent(50), personChild], group_type_mapping: { '0': 'organization' } })

        const result = await evaluateLocally(distinctId, {
          groups: { organization: groupKey },
          groupProperties: { organization: { region: 'us' } },
        })
        expect(result.getFlag('org-parent')).toBe(expected)
        expect(result.getFlag('person-child')).toBe(expected)
        expect(result.unresolvedFlags).toEqual({})
      }
    )

    it.each([
      // 'person-parent.user' hashes into a 50% rollout and 'person-parent.acme' does not.
      ['user', 'acme', true],
      ['acme', 'user', false],
    ])(
      'a group flag depending on a person flag reads person properties and buckets by the distinct id %s',
      async (distinctId, groupKey, expected) => {
        setup({
          flags: [
            {
              id: 1,
              key: 'person-parent',
              active: true,
              filters: {
                groups: [
                  {
                    properties: [{ key: 'region', type: 'person', operator: 'exact', value: 'us' }],
                    rollout_percentage: 50,
                  },
                ],
              },
            },
            {
              id: 2,
              key: 'org-child',
              active: true,
              filters: {
                aggregation_group_type_index: 0,
                groups: [{ properties: [dependsOn('person-parent')], rollout_percentage: 100 }],
              },
            },
          ],
          group_type_mapping: { '0': 'organization' },
        })

        const result = await evaluateLocally(distinctId, {
          groups: { organization: groupKey },
          personProperties: { region: 'us' },
          groupProperties: { organization: { region: 'eu' } },
        })
        expect(result.getFlag('person-parent')).toBe(expected)
        expect(result.getFlag('org-child')).toBe(expected)
        expect(result.unresolvedFlags).toEqual({})
      }
    )
  })

  describe('filter type scoping', () => {
    const cohortFlag = flag('cohort-flag', [{ key: 'id', type: 'cohort', value: 'c1', operator: 'in' }])
    const metadataFilter = (operator: string, value: unknown): object => ({
      key: 'created_at',
      type: 'person_metadata',
      operator,
      value,
    })

    it.each([
      ['is_not_set', null],
      ['is_date_before', '2025-01-01T10:00:00Z'],
      ['is_date_after', '2025-01-01T10:00:00Z'],
    ])('a listed person_metadata key with %s does not resolve from the listing', async (operator, value) => {
      setup(
        {
          flags: [flag('flag', [metadataFilter(operator, value)]), cohortFlag],
          cohorts: { c1: { type: 'AND', values: [metadataFilter(operator, value)] } },
        },
        { flag: 'remote', 'cohort-flag': 'remote' }
      )

      for (const key of ['flag', 'cohort-flag']) {
        const result = await posthog.evaluateFlags('user', {
          flagKeys: [key],
          onlyEvaluateLocally: true,
          personPropertyKeysKnownAbsent: ['created_at'],
        })
        expect(result.getFlag(key)).toBeUndefined()
        expect(await posthog.getFeatureFlag(key, 'user', { personPropertyKeysKnownAbsent: ['created_at'] })).toBe(
          'remote'
        )
      }
      expect(flagsRequests()).toHaveLength(2)
    })

    it.each([[[]], [['created_at']]])(
      'a person_metadata key with a supplied value falls back to the server whether or not it is listed (%j)',
      async (personPropertyKeysKnownAbsent) => {
        const filter = metadataFilter('is_date_before', '2025-01-01T10:00:00Z')
        setup(
          {
            flags: [flag('flag', [filter]), cohortFlag],
            cohorts: { c1: { type: 'AND', values: [filter] } },
          },
          { flag: 'remote', 'cohort-flag': 'remote' }
        )

        const options = {
          personProperties: { created_at: '2020-01-01T10:00:00Z' },
          personPropertyKeysKnownAbsent,
        }
        expect(await posthog.getFeatureFlag('flag', 'user', options)).toBe('remote')
        expect(await posthog.getFeatureFlag('cohort-flag', 'user', options)).toBe('remote')
        expect(flagsRequests()).toHaveLength(2)
      }
    )

    it('a person listing does not apply to a group filter in a person condition', async () => {
      setup(
        {
          flags: [
            flag('flag', [{ key: 'tier', type: 'group', group_type_index: 0, operator: 'is_not_set', value: null }]),
          ],
          group_type_mapping: { '0': 'organization' },
        },
        { flag: 'remote' }
      )

      expect(
        await posthog.getFeatureFlag('flag', 'user', {
          groups: { organization: 'acme' },
          personPropertyKeysKnownAbsent: ['tier'],
        })
      ).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
    })

    it('a person listing does not apply to a group flag', async () => {
      setup(
        {
          flags: [
            flag(
              'org-flag',
              [{ key: 'tier', type: 'group', group_type_index: 0, operator: 'is_not_set', value: null }],
              {
                aggregation_group_type_index: 0,
              }
            ),
          ],
          group_type_mapping: { '0': 'organization' },
        },
        { 'org-flag': 'remote' }
      )

      expect(
        await posthog.getFeatureFlag('org-flag', 'user', {
          groups: { organization: 'acme' },
          personPropertyKeysKnownAbsent: ['tier'],
        })
      ).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
    })

    it.each([
      ['a person filter', { key: 'plan', type: 'person', operator: 'is_not_set', value: null }],
      [
        'a group filter of another group type',
        { key: 'plan', type: 'group', group_type_index: 1, operator: 'is_not_set', value: null },
      ],
      ['a person_metadata filter', { key: 'plan', type: 'person_metadata', operator: 'is_not_set', value: null }],
    ])('a group listing does not apply to %s in a group condition', async (_name, filter) => {
      setup(
        {
          flags: [flag('org-flag', [filter], { aggregation_group_type_index: 0 })],
          group_type_mapping: { '0': 'organization', '1': 'project' },
        },
        { 'org-flag': 'remote' }
      )

      expect(
        await posthog.getFeatureFlag('org-flag', 'user', {
          groups: { organization: 'acme', project: 'web' },
          groupPropertyKeysKnownAbsent: { organization: ['plan'] },
        })
      ).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
    })

    it('a group listing does not apply to a person cohort leaf in a person condition', async () => {
      setup(
        {
          flags: [cohortFlag],
          cohorts: { c1: { type: 'AND', values: [personFilter('is_not_set', null)] } },
          group_type_mapping: { '0': 'organization' },
        },
        { 'cohort-flag': 'remote' }
      )

      expect(
        await posthog.getFeatureFlag('cohort-flag', 'user', {
          groups: { organization: 'acme' },
          groupPropertyKeysKnownAbsent: { organization: ['plan'] },
        })
      ).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
    })

    it.each([
      [
        'a person flag on a group dependency with a person listing',
        { aggregation_group_type_index: 0 },
        {},
        { key: 'tier', type: 'group', group_type_index: 0, operator: 'is_not_set', value: null },
        { personPropertyKeysKnownAbsent: ['tier'] },
      ],
      [
        'a group flag on a person dependency with a group listing',
        {},
        { aggregation_group_type_index: 0 },
        personFilter('is_not_set', null),
        { groupPropertyKeysKnownAbsent: { organization: ['plan'] } },
      ],
      [
        'a group flag on a dependency of another group type',
        { aggregation_group_type_index: 1 },
        { aggregation_group_type_index: 0 },
        { key: 'tier', type: 'group', group_type_index: 1, operator: 'is_not_set', value: null },
        { groupPropertyKeysKnownAbsent: { organization: ['tier'] } },
      ],
    ])(
      'a dependency does not use the listing of another aggregation: %s',
      async (_name, baseExtra, dependentExtra, baseFilter, listing) => {
        setup(
          {
            flags: [
              flag('base', [baseFilter], baseExtra),
              flag(
                'dependent',
                [{ key: 'base', type: 'flag', value: true, operator: 'flag_evaluates_to', dependency_chain: ['base'] }],
                dependentExtra
              ),
            ],
            group_type_mapping: { '0': 'organization', '1': 'project' },
          },
          { dependent: 'remote' }
        )

        const options = {
          groups: { organization: 'acme', project: 'web' },
          personProperties: { plan: 'pro' },
          groupProperties: { organization: { tier: 'gold' }, project: { tier: 'gold' } },
          ...listing,
        }
        expect(await posthog.getFeatureFlag('dependent', 'user', options)).toBe(false)
        expect(flagsRequests()).toHaveLength(0)
      }
    )
  })

  describe('person filters in group conditions read the person', () => {
    const planFilter = (type: string | undefined, operator = 'exact', value: unknown = 'pro'): object => ({
      key: 'plan',
      ...(type === undefined ? {} : { type }),
      ...(type === 'group' ? { group_type_index: 0 } : {}),
      operator,
      value,
    })
    const inCohort = (id: string): object => ({ key: 'id', type: 'cohort', value: id, operator: 'in' })
    const orgFlag = (key: string, filter: object): object => flag(key, [filter], { aggregation_group_type_index: 0 })

    function setupPlanFlags(filter: (operator?: string, value?: unknown) => object): void {
      setup(
        {
          flags: [
            orgFlag('org-filter', filter()),
            orgFlag('org-cohort', inCohort('c1')),
            orgFlag('org-nested-cohort', inCohort('c2')),
            flag('person-dependent', [
              {
                key: 'org-filter',
                type: 'flag',
                value: true,
                operator: 'flag_evaluates_to',
                dependency_chain: ['org-filter'],
              },
            ]),
            {
              ...flag('mixed', [filter()]),
              filters: {
                groups: [{ properties: [filter()], rollout_percentage: 100, aggregation_group_type_index: 0 }],
              },
            },
            orgFlag('org-filter-not-set', filter('is_not_set', null)),
            orgFlag('org-cohort-not-set', inCohort('c3')),
          ],
          cohorts: {
            c1: { type: 'AND', values: [filter()] },
            c2: { type: 'AND', values: [{ type: 'OR', values: [inCohort('c1')] }] },
            c3: { type: 'AND', values: [filter('is_not_set', null)] },
          },
          group_type_mapping: { '0': 'organization' },
        },
        { 'org-filter-not-set': 'remote', 'org-cohort-not-set': 'remote' }
      )
    }

    const planKeys = ['org-filter', 'org-cohort', 'org-nested-cohort', 'person-dependent', 'mixed']

    it.each([
      ['free', 'pro', false],
      ['pro', 'free', true],
    ])('a person filter reads the person plan %s, not the organization plan %s', async (person, org, expected) => {
      setupPlanFlags((operator, value) => planFilter('person', operator, value))

      for (const key of planKeys) {
        expect(
          await posthog.getFeatureFlag(key, 'user', {
            groups: { organization: 'acme' },
            personProperties: { plan: person },
            groupProperties: { organization: { plan: org } },
          })
        ).toBe(expected)
      }
      expect(flagsRequests()).toHaveLength(0)
    })

    it.each(['org-filter-not-set', 'org-cohort-not-set'])(
      'a person filter in %s uses the person listing over a supplied organization value',
      async (key) => {
        setupPlanFlags((operator, value) => planFilter('person', operator, value))

        expect(
          await posthog.getFeatureFlag(key, 'user', {
            groups: { organization: 'acme' },
            groupProperties: { organization: { plan: 'pro' } },
            personPropertyKeysKnownAbsent: ['plan'],
          })
        ).toBe(true)
        expect(flagsRequests()).toHaveLength(0)
      }
    )

    it.each([
      ['a group', 'group'],
      ['an untyped', undefined],
    ])('%s filter still reads the organization plan', async (_name, type) => {
      setupPlanFlags((operator, value) => planFilter(type, operator, value))

      for (const key of planKeys) {
        expect(
          await posthog.getFeatureFlag(key, 'user', {
            groups: { organization: 'acme' },
            personProperties: { plan: 'free' },
            groupProperties: { organization: { plan: 'pro' } },
          })
        ).toBe(true)
      }
      expect(flagsRequests()).toHaveLength(0)
    })

    it('a group filter still uses the organization listing, and a group cohort leaf still uses no listing', async () => {
      setupPlanFlags((operator, value) => planFilter('group', operator, value))

      const options = {
        groups: { organization: 'acme' },
        personProperties: { plan: 'pro' },
        groupProperties: { organization: { plan: 'pro' } },
        groupPropertyKeysKnownAbsent: { organization: ['plan'] },
        personPropertyKeysKnownAbsent: ['plan'],
      }
      expect(await posthog.getFeatureFlag('org-filter-not-set', 'user', options)).toBe(true)
      expect(await posthog.getFeatureFlag('org-cohort-not-set', 'user', options)).toBe(false)
      expect(flagsRequests()).toHaveLength(0)
    })
  })

  describe('remote /flags body', () => {
    // The flag is inconclusive because of an unrelated missing property.
    const inconclusive = { flags: [flag('flag', [personFilter('exact', 'x', 'email')])] }

    it('includes the listed keys on fallback from getFeatureFlag', async () => {
      setup(inconclusive, { flag: 'remote' })

      expect(
        await posthog.getFeatureFlag('flag', 'user', {
          personPropertyKeysKnownAbsent: ['plan'],
          groupPropertyKeysKnownAbsent: { organization: ['tier'] },
        })
      ).toBe('remote')
      expect(flagsRequests()[0]).toMatchObject({
        person_property_keys_known_absent: ['plan'],
        group_property_keys_known_absent: { organization: ['tier'] },
      })
    })

    it('includes the listed keys on fallback from getAllFlags and evaluateFlags', async () => {
      setup(inconclusive, { flag: 'remote' })

      await posthog.getAllFlags('user', { personPropertyKeysKnownAbsent: ['plan'] })
      await posthog.evaluateFlags('user', { personPropertyKeysKnownAbsent: ['plan'] })
      expect(flagsRequests()).toHaveLength(2)
      for (const body of flagsRequests()) {
        expect(body.person_property_keys_known_absent).toEqual(['plan'])
      }
    })

    it('sends a __proto__ group type as a normal key', async () => {
      setup(inconclusive, { flag: 'remote' })

      await posthog.getFeatureFlag('flag', 'user', {
        groupPropertyKeysKnownAbsent: JSON.parse('{"__proto__": ["tier"]}'),
      })
      const sent = flagsRequests()[0].group_property_keys_known_absent
      expect(Object.keys(sent)).toEqual(['__proto__'])
      expect(sent['__proto__']).toEqual(['tier'])
    })

    it('sends the keys as they were when evaluation started', async () => {
      setup(inconclusive, { flag: 'remote' })
      const personKeys = ['plan']
      const organizationKeys = ['tier']

      const result = posthog.getFeatureFlag('flag', 'user', {
        personPropertyKeysKnownAbsent: personKeys,
        groupPropertyKeysKnownAbsent: { organization: organizationKeys },
      })
      personKeys.push('email')
      organizationKeys.push('size')
      expect(await result).toBe('remote')
      expect(flagsRequests()[0]).toMatchObject({
        person_property_keys_known_absent: ['plan'],
        group_property_keys_known_absent: { organization: ['tier'] },
      })
    })

    it('skips a group type whose list is undefined', async () => {
      setup(inconclusive, { flag: 'remote' })

      // Plain JavaScript callers can pass an undefined list despite the type.
      const groupPropertyKeysKnownAbsent = { organization: undefined, project: ['tier'] } as any
      expect(await posthog.getFeatureFlag('flag', 'user', { groupPropertyKeysKnownAbsent })).toBe('remote')
      expect(flagsRequests()[0].group_property_keys_known_absent).toEqual({ project: ['tier'] })
    })

    it('omits the fields when nothing was listed', async () => {
      setup(inconclusive, { flag: 'remote' })

      await posthog.getFeatureFlag('flag', 'user')
      await posthog.getFeatureFlag('flag', 'user', {
        personPropertyKeysKnownAbsent: [],
        groupPropertyKeysKnownAbsent: { organization: [] },
      })
      expect(flagsRequests()).toHaveLength(2)
      for (const body of flagsRequests()) {
        expect(body).not.toHaveProperty('person_property_keys_known_absent')
        expect(body).not.toHaveProperty('group_property_keys_known_absent')
      }
    })
  })

  describe('capture with sendFeatureFlags', () => {
    it('applies the listed keys locally', async () => {
      setup({ flags: [flag('flag', [personFilter('is_not_set', null)])] }, { flag: 'remote' })
      await posthog.reloadFeatureFlags()

      await posthog.captureImmediate({
        distinctId: 'user',
        event: 'local',
        sendFeatureFlags: { personProperties: { plan: 'pro' }, personPropertyKeysKnownAbsent: ['plan'] },
      })
      expect(sentEvents(mockedFetch)[0].properties['$feature/flag']).toBe(true)
      expect(flagsRequests()).toHaveLength(0)
    })

    it('sends the listed keys to /flags when no local definitions are loaded', async () => {
      setup({ flags: [] }, { flag: 'remote' })

      await posthog.captureImmediate({
        distinctId: 'user',
        event: 'remote',
        sendFeatureFlags: {
          personPropertyKeysKnownAbsent: ['plan'],
          groupPropertyKeysKnownAbsent: { organization: ['tier'] },
        },
      })
      expect(sentEvents(mockedFetch)[0].properties['$feature/flag']).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
      expect(flagsRequests()[0]).toMatchObject({
        person_property_keys_known_absent: ['plan'],
        group_property_keys_known_absent: { organization: ['tier'] },
      })
    })
  })

  describe('1000-key limit', () => {
    const keys = (count: number): string[] => Array.from({ length: count }, () => 'plan')

    it('accepts 1000 keys, counting duplicates', async () => {
      setup({ flags: [flag('flag', [personFilter('is_not_set', null)])] })

      expect(await posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: keys(1000) })).toBe(true)
    })

    it('rejects more person keys without a request', async () => {
      setup({ flags: [flag('flag', [personFilter('exact', 'x', 'email')])] }, { flag: 'remote' })

      await expect(
        posthog.getFeatureFlag('flag', 'user', { personPropertyKeysKnownAbsent: keys(1001) })
      ).rejects.toThrow('personPropertyKeysKnownAbsent allows at most 1000 keys')
      await expect(posthog.evaluateFlags('user', { personPropertyKeysKnownAbsent: keys(1001) })).rejects.toThrow()
      expect(flagsRequests()).toHaveLength(0)
    })

    it.each([
      ['person', { personPropertyKeysKnownAbsent: keys(1001) }],
      ['group', { groupPropertyKeysKnownAbsent: { organization: keys(1001) } }],
    ])(
      'over the limit for %s keys, capture with sendFeatureFlags sends the event without flag properties',
      async (_name, sendFeatureFlags) => {
        setup({ flags: [flag('flag', [personFilter('exact', 'x', 'email')])] }, { flag: 'remote' })

        await posthog.captureImmediate({ distinctId: 'user', event: 'over-limit', sendFeatureFlags })
        const [event] = sentEvents(mockedFetch)
        expect(event.event).toBe('over-limit')
        expect(event.properties).not.toHaveProperty('$feature/flag')
        expect(event.properties).not.toHaveProperty('$active_feature_flags')
        expect(flagsRequests()).toHaveLength(0)
      }
    )

    it('rejects more keys for one group type without a request', async () => {
      setup({ flags: [flag('flag', [personFilter('exact', 'x', 'email')])] }, { flag: 'remote' })

      await expect(
        posthog.getAllFlags('user', { groupPropertyKeysKnownAbsent: { organization: keys(1001) } })
      ).rejects.toThrow('groupPropertyKeysKnownAbsent allows at most 1000 keys per group type')
      expect(flagsRequests()).toHaveLength(0)
    })
  })

  describe('unusable group keys count as no group key', () => {
    const unusableGroupKeys: [string, unknown][] = [
      ['an empty string', ''],
      ['null', null],
      ['undefined', undefined],
      ['true', true],
      ['false', false],
      ['an array', ['acme']],
      ['an object', { id: 'acme' }],
      ['NaN', NaN],
      ['Infinity', Infinity],
      ['-Infinity', -Infinity],
    ]
    const tierFilter = { key: 'tier', type: 'group', group_type_index: 0, operator: 'is_not_set', value: null }
    const orgFlag = { ...flag('org-flag', [], { aggregation_group_type_index: 0 }), id: 1 }
    const orgTierFlag = { ...flag('org-tier', [tierFilter], { aggregation_group_type_index: 0 }), id: 2 }
    const mixedFlag = {
      id: 3,
      key: 'mixed',
      active: true,
      filters: {
        groups: [
          { properties: [], rollout_percentage: 100, aggregation_group_type_index: 0 },
          { properties: [personFilter('exact')], rollout_percentage: 100 },
        ],
      },
    }
    const personChild = {
      ...flag('person-child', [
        { key: 'org-flag', type: 'flag', value: true, operator: 'flag_evaluates_to', dependency_chain: ['org-flag'] },
      ]),
      id: 4,
    }
    const allFlags = {
      flags: [orgFlag, orgTierFlag, mixedFlag, personChild],
      group_type_mapping: { '0': 'organization' },
    }
    const remote = { 'org-flag': 'remote', 'org-tier': 'remote', mixed: 'remote', 'person-child': 'remote' }

    describe.each(unusableGroupKeys)('with %s', (_name, groupKey) => {
      const groups = { organization: groupKey } as any

      it('a group flag resolves to false locally without a /flags call', async () => {
        setup(allFlags, remote)

        const result = await posthog.evaluateFlags('user', {
          flagKeys: ['org-flag', 'org-tier'],
          groups,
          onlyEvaluateLocally: true,
        })
        expect(result.getFlag('org-flag')).toBe(false)
        expect(result.getFlag('org-tier')).toBe(false)
        expect(result.unresolvedFlags).toEqual({})
        expect(await posthog.getFeatureFlag('org-flag', 'user', { groups })).toBe(false)
        expect(await posthog.getFeatureFlag('org-tier', 'user', { groups })).toBe(false)
        expect(flagsRequests()).toHaveLength(0)
      })

      it('a mixed flag skips the group condition and the person condition decides', async () => {
        setup(allFlags, remote)

        expect(await posthog.getFeatureFlag('mixed', 'user', { groups, personProperties: { plan: 'free' } })).toBe(
          false
        )
        expect(await posthog.getFeatureFlag('mixed', 'user', { groups, personProperties: { plan: 'pro' } })).toBe(true)
        expect(flagsRequests()).toHaveLength(0)
      })

      it('a group flag dependency resolves to false', async () => {
        setup(allFlags, remote)

        const result = await posthog.evaluateFlags('user', {
          flagKeys: ['person-child'],
          groups,
          onlyEvaluateLocally: true,
        })
        expect(result.getFlag('person-child')).toBe(false)
        expect(result.unresolvedFlags).toEqual({})
        expect(await posthog.getFeatureFlag('person-child', 'user', { groups })).toBe(false)
        expect(flagsRequests()).toHaveLength(0)
      })

      it('does not crash bulk evaluation or capture with flags', async () => {
        setup(allFlags, remote)
        await posthog.reloadFeatureFlags()

        const expected = { 'org-flag': false, 'org-tier': false, mixed: true, 'person-child': false }
        const personProperties = { plan: 'pro' }
        expect(await posthog.getAllFlags('user', { groups, personProperties })).toEqual(expected)
        const result = await posthog.evaluateFlags('user', { groups, personProperties })
        expect(result.unresolvedFlags).toEqual({})
        for (const [key, value] of Object.entries(expected)) {
          expect(result.getFlag(key)).toBe(value)
        }

        for (const onlyEvaluateLocally of [true, false]) {
          await posthog.captureImmediate({
            distinctId: 'user',
            event: 'with-flags',
            groups,
            sendFeatureFlags: { personProperties, onlyEvaluateLocally },
          })
        }
        for (const event of sentEvents(mockedFetch)) {
          expect(event.properties['$feature/org-flag']).toBe(false)
          expect(event.properties['$feature/mixed']).toBe(true)
          expect(event.properties['$feature/person-child']).toBe(false)
        }
        expect(sentEvents(mockedFetch)).toHaveLength(2)
        expect(flagsRequests()).toHaveLength(0)
      })
    })

    it.each([
      // 'org-half.beta' and 'org-half.3' hash into a 50% rollout, 'org-half.acme' and 'org-half.7' do not.
      ['beta', true],
      ['acme', false],
      [3, true],
      [7, false],
    ])('a usable key %j still buckets as before', async (groupKey, expected) => {
      setup({
        flags: [flag('org-half', [], { aggregation_group_type_index: 0 })].map((f: any) => ({
          ...f,
          filters: { ...f.filters, groups: [{ properties: [], rollout_percentage: 50 }] },
        })),
        group_type_mapping: { '0': 'organization' },
      })

      const groups = { organization: groupKey } as any
      expect(await posthog.getFeatureFlag('org-half', 'user', { groups })).toBe(expected)
      expect(await posthog.getFeatureFlag('org-half', 'user', { groups: { organization: String(groupKey) } })).toBe(
        expected
      )
    })

    const groupKeyFilter = (value: string): object => ({
      key: '$group_key',
      type: 'group',
      group_type_index: 0,
      operator: 'exact',
      value: [value],
    })
    class DatabaseId {
      toJSON(): string {
        return 'beta'
      }
    }

    it.each([
      ['a database ID', new DatabaseId(), 'beta'],
      ['a Date', new Date('2026-01-02T03:04:05.678Z'), '2026-01-02T03:04:05.678Z'],
      ['a boxed string', Object('beta'), 'beta'],
      ['a BigInt', BigInt(42), '42'],
    ])('%s counts as the text that a /flags request carries', async (_name, groupKey, text) => {
      const byOrganization = { aggregation_group_type_index: 0 }
      const holdout = { id: 727, exclusion_percentage: 100 }
      const half = { ...byOrganization, groups: [{ properties: [], rollout_percentage: 50 }] }
      setup(
        {
          ...allFlags,
          flags: [
            orgFlag,
            mixedFlag,
            personChild,
            { ...flag('org-key', [groupKeyFilter(text)], byOrganization), id: 5 },
            { ...flag('org-holdout', [], { ...byOrganization, holdout }), id: 6 },
            // Every text above hashes into the 50% rollout of org-half-3, and none into that of org-half-14.
            { ...flag('org-half-3', [], half), id: 7 },
            { ...flag('org-half-14', [], half), id: 8 },
          ],
        },
        remote
      )
      const groups = { organization: groupKey } as any
      const expected = {
        'org-flag': true,
        mixed: true,
        'person-child': true,
        'org-key': true,
        'org-holdout': 'holdout-727',
        'org-half-3': true,
        'org-half-14': false,
      }

      expect(await posthog.getAllFlags('user', { groups })).toEqual(expected)
      const snapshot = await posthog.evaluateFlags('user', { groups })
      for (const [key, value] of Object.entries(expected)) {
        expect(snapshot.getFlag(key)).toBe(value)
        expect(await posthog.getFeatureFlag(key, 'user', { groups })).toBe(value)
      }

      for (const onlyEvaluateLocally of [true, false]) {
        await posthog.captureImmediate({
          distinctId: 'user',
          event: 'with-flags',
          groups,
          sendFeatureFlags: { onlyEvaluateLocally },
        })
      }
      const events = sentEvents(mockedFetch)
      expect(events).toHaveLength(2)
      for (const { properties } of events) {
        for (const [key, value] of Object.entries(expected)) {
          expect(properties[`$feature/${key}`]).toBe(value)
        }
      }
      expect(flagsRequests()).toHaveLength(0)
    })

    it('capture requests flags with the text of a BigInt key when no local definitions are loaded', async () => {
      setup({ flags: [] }, remote)

      await posthog.captureImmediate({
        distinctId: 'user',
        event: 'with-flags',
        groups: { organization: BigInt(42) } as any,
        sendFeatureFlags: true,
      })
      expect(flagsRequests().map(({ groups }) => groups)).toEqual([{ organization: '42' }])
      expect(sentEvents(mockedFetch)[0].properties['$feature/org-flag']).toBe('remote')
    })

    it('a flag read resolves a key object once, under the name of its group type', async () => {
      setup(allFlags, remote)
      const names: string[] = []
      const groupKey = { toJSON: (name: string) => `${names.push(name)}` }

      await posthog.getAllFlags('user', { groups: { organization: groupKey } as any, onlyEvaluateLocally: true })
      expect(names).toEqual(['organization'])
    })

    it.each([
      [
        'throws',
        () => {
          throw new Error('toJSON failed')
        },
        // A request can't carry this key, so person-key stays unresolved.
        { 'org-flag': false },
      ],
      ['returns an object', () => ({ id: 'beta' }), { 'org-flag': false, 'person-key': false }],
    ])('a key whose toJSON method %s still counts as no group key', async (_name, toJSON, expected) => {
      setup({ ...allFlags, flags: [orgFlag, { ...flag('person-key', [groupKeyFilter('beta')]), id: 5 }] }, remote)

      const groups = { organization: { toJSON } } as any
      expect(await posthog.getAllFlags('user', { groups, onlyEvaluateLocally: true })).toEqual(expected)
    })

    it.each(['acme', 0])('a usable key %j without the needed group properties stays inconclusive', async (groupKey) => {
      setup(allFlags, remote)

      const groups = { organization: groupKey } as any
      const result = await posthog.evaluateFlags('user', { flagKeys: ['org-tier'], groups, onlyEvaluateLocally: true })
      expect(result.getFlag('org-tier')).toBeUndefined()
      expect(await posthog.getFeatureFlag('org-tier', 'user', { groups })).toBe('remote')
      expect(flagsRequests()).toHaveLength(1)
    })
  })

  describe('group conditions without a usable key are skipped per condition', () => {
    const proFilter = personFilter('exact', ['pro'])
    // Group-aggregated flag whose only condition is a person condition (explicit null aggregation).
    const orgPersonFlag = {
      id: 10,
      key: 'org-person',
      active: true,
      filters: {
        aggregation_group_type_index: 0,
        groups: [{ properties: [proFilter], rollout_percentage: 100, aggregation_group_type_index: null }],
      },
    }
    // Group-aggregated flag: an inherited group condition first, then a person condition.
    const orgMixedFlag = {
      id: 11,
      key: 'org-mixed',
      active: true,
      filters: {
        aggregation_group_type_index: 0,
        groups: [
          { properties: [], rollout_percentage: 100 },
          { properties: [proFilter], rollout_percentage: 100, aggregation_group_type_index: null },
        ],
      },
    }
    const orgOnlyFlag = { ...flag('org-only', [], { aggregation_group_type_index: 0 }), id: 12 }
    const dependsOnOrgPerson = {
      ...flag('depends-on-org-person', [
        {
          key: 'org-person',
          type: 'flag',
          value: true,
          operator: 'flag_evaluates_to',
          dependency_chain: ['org-person'],
        },
      ]),
      id: 13,
    }
    const holdoutFlag = (key: string, id: number, exclusionPercentage: number): object => ({
      id,
      key,
      active: true,
      filters: {
        aggregation_group_type_index: 0,
        holdout: { id: 727, exclusion_percentage: exclusionPercentage },
        groups: [{ properties: [], rollout_percentage: 100 }],
      },
    })
    const allFlags = {
      flags: [
        orgPersonFlag,
        orgMixedFlag,
        orgOnlyFlag,
        dependsOnOrgPerson,
        holdoutFlag('org-holdout', 14, 50),
        holdoutFlag('org-holdout-zero', 15, 0),
      ],
      group_type_mapping: { '0': 'organization' },
    }
    const remote = {
      'org-person': 'remote',
      'org-mixed': 'remote',
      'org-only': 'remote',
      'depends-on-org-person': 'remote',
      'org-holdout': 'remote',
      'org-holdout-zero': 'remote',
    }
    const noKeyGroups: [string, Record<string, unknown>][] = [
      ['no organization group', {}],
      ['an empty organization key', { organization: '' }],
    ]

    describe.each(noKeyGroups)('with %s', (_name, groups) => {
      it.each([
        ['pro', true],
        ['free', false],
      ])('a person condition in a group flag decides for plan %s', async (plan, expected) => {
        setup(allFlags, remote)
        const personProperties = { plan }

        expect(await posthog.getFeatureFlag('org-person', 'user', { groups, personProperties })).toBe(expected)
        const result = await posthog.evaluateFlags('user', {
          flagKeys: ['org-person'],
          groups,
          personProperties,
          onlyEvaluateLocally: true,
        })
        expect(result.getFlag('org-person')).toBe(expected)
        expect(result.unresolvedFlags).toEqual({})
        expect(flagsRequests()).toHaveLength(0)
      })

      it.each([
        ['pro', true],
        ['free', false],
      ])('a dependency on that flag resolves for plan %s', async (plan, expected) => {
        setup(allFlags, remote)
        const personProperties = { plan }

        expect(await posthog.getFeatureFlag('depends-on-org-person', 'user', { groups, personProperties })).toBe(
          expected
        )
        const result = await posthog.evaluateFlags('user', {
          flagKeys: ['depends-on-org-person'],
          groups,
          personProperties,
          onlyEvaluateLocally: true,
        })
        expect(result.getFlag('depends-on-org-person')).toBe(expected)
        expect(result.unresolvedFlags).toEqual({})
        expect(flagsRequests()).toHaveLength(0)
      })

      it.each([
        ['pro', true],
        ['free', false],
      ])('a skipped group condition lets the later person condition decide for plan %s', async (plan, expected) => {
        setup(allFlags, remote)

        expect(await posthog.getFeatureFlag('org-mixed', 'user', { groups, personProperties: { plan } })).toBe(expected)
        expect(flagsRequests()).toHaveLength(0)
      })

      it('a group flag with only group conditions stays false', async () => {
        setup(allFlags, remote)

        expect(await posthog.getFeatureFlag('org-only', 'user', { groups })).toBe(false)
        expect(await posthog.getFeatureFlag('org-holdout-zero', 'user', { groups })).toBe(false)
        expect(flagsRequests()).toHaveLength(0)
      })

      it('a group flag with a holdout is missing_context', async () => {
        setup(allFlags, remote)

        const result = await posthog.evaluateFlags('user', {
          flagKeys: ['org-holdout'],
          groups,
          onlyEvaluateLocally: true,
        })
        expect(result.getFlag('org-holdout')).toBeUndefined()
        expect(result.unresolvedFlags).toEqual({ 'org-holdout': 'missing_context' })
        expect(await posthog.getFeatureFlag('org-holdout', 'user', { groups, onlyEvaluateLocally: true })).toBe(
          undefined
        )
        expect(flagsRequests()).toHaveLength(0)
        expect(await posthog.getFeatureFlag('org-holdout', 'user', { groups })).toBe('remote')
        expect(flagsRequests()).toHaveLength(1)
      })
    })

    it('a person condition in a group flag reads person properties when the key is usable', async () => {
      setup(allFlags, remote)

      const groups = { organization: 'acme' }
      const groupProperties = { organization: { plan: 'free' } }
      expect(
        await posthog.getFeatureFlag('org-person', 'user', {
          groups,
          groupProperties,
          personProperties: { plan: 'pro' },
        })
      ).toBe(true)
      expect(
        await posthog.getFeatureFlag('org-person', 'user', {
          groups,
          groupProperties: { organization: { plan: 'pro' } },
          personProperties: { plan: 'free' },
        })
      ).toBe(false)
      expect(flagsRequests()).toHaveLength(0)
    })

    describe('a person condition in a group flag buckets by the person', () => {
      const halfPersonFlag = (extra: object = {}): object => ({
        id: 16,
        key: 'org-person-half',
        active: true,
        filters: {
          aggregation_group_type_index: 0,
          groups: [{ properties: [], rollout_percentage: 50, aggregation_group_type_index: null }],
        },
        ...extra,
      })
      const groups = { organization: 'acme' }

      it.each([
        // 'org-person-half.acme' and 'org-person-half.alice' hash inside a 50% rollout, 'org-person-half.bob' does not.
        ['alice', true],
        ['bob', false],
      ])('by distinct id %s, not the usable group key', async (distinctId, expected) => {
        setup(
          { flags: [halfPersonFlag()], group_type_mapping: { '0': 'organization' } },
          { 'org-person-half': 'remote' }
        )

        expect(await posthog.getFeatureFlag('org-person-half', distinctId, { groups })).toBe(expected)
        expect(flagsRequests()).toHaveLength(0)
      })

      it.each([
        // 'org-person-half.laptop' hashes inside a 50% rollout, 'org-person-half.phone' does not.
        ['laptop', true],
        ['phone', false],
      ])('by $device_id %s with device_id bucketing', async (deviceId, expected) => {
        setup(
          {
            flags: [halfPersonFlag({ bucketing_identifier: 'device_id' })],
            group_type_mapping: { '0': 'organization' },
          },
          { 'org-person-half': 'remote' }
        )

        expect(
          await posthog.getFeatureFlag('org-person-half', 'alice', {
            groups,
            personProperties: { $device_id: deviceId },
          })
        ).toBe(expected)
        expect(flagsRequests()).toHaveLength(0)
      })

      it('is missing_context with device_id bucketing and no $device_id', async () => {
        setup(
          {
            flags: [halfPersonFlag({ bucketing_identifier: 'device_id' })],
            group_type_mapping: { '0': 'organization' },
          },
          { 'org-person-half': 'remote' }
        )

        const result = await posthog.evaluateFlags('alice', {
          flagKeys: ['org-person-half'],
          groups,
          onlyEvaluateLocally: true,
        })
        expect(result.getFlag('org-person-half')).toBeUndefined()
        expect(result.unresolvedFlags).toEqual({ 'org-person-half': 'missing_context' })
        expect(await posthog.getFeatureFlag('org-person-half', 'alice', { groups })).toBe('remote')
        expect(flagsRequests()).toHaveLength(1)
      })
    })

    it.each([
      // 'holdout-d' hashes inside a 50% holdout, 'holdout-acme' does not.
      ['d', 'holdout-727'],
      ['acme', true],
    ])('a group flag with a holdout and usable key %j is unchanged', async (groupKey, expected) => {
      setup(allFlags, remote)

      expect(await posthog.getFeatureFlag('org-holdout', 'user', { groups: { organization: groupKey } })).toBe(expected)
      expect(flagsRequests()).toHaveLength(0)
    })
  })

  describe('a listed feature enrollment key', () => {
    // sdk-specs local-feature-flag-evaluator: a listed `$feature_enrollment/<flag key>` means the person
    // is not enrolled, wins over a supplied value, and evaluation continues through release conditions.
    const enrollmentKey = '$feature_enrollment/beta-feature'
    const betaFeature = (rolloutPercentage: number, extra: object = {}): object => ({
      id: 1,
      key: 'beta-feature',
      active: true,
      filters: {
        feature_enrollment: true,
        groups: [{ properties: [], rollout_percentage: rolloutPercentage }],
        ...extra,
      },
    })

    it.each([
      [0, undefined, false],
      [0, true, false],
      [0, 'true', false],
      [100, undefined, true],
      [100, false, true],
    ])(
      'continues through release conditions (rollout %i, supplied %p)',
      async (rolloutPercentage, enrollment, expected) => {
        setup({ flags: [betaFeature(rolloutPercentage)] }, { 'beta-feature': 'remote' })

        expect(
          await posthog.getFeatureFlag('beta-feature', 'user', {
            personProperties: enrollment === undefined ? {} : { [enrollmentKey]: enrollment },
            personPropertyKeysKnownAbsent: [enrollmentKey],
          })
        ).toBe(expected)
        expect(flagsRequests()).toHaveLength(0)
      }
    )

    it('continues through a holdout', async () => {
      setup(
        {
          flags: [
            betaFeature(100, {
              holdout: { id: 727, exclusion_percentage: 100 },
              multivariate: { variants: [{ key: 'test', rollout_percentage: 100 }] },
            }),
          ],
        },
        { 'beta-feature': 'remote' }
      )

      expect(
        await posthog.getFeatureFlag('beta-feature', 'user', {
          personProperties: { [enrollmentKey]: true },
          personPropertyKeysKnownAbsent: [enrollmentKey],
        })
      ).toBe('holdout-727')
      expect(flagsRequests()).toHaveLength(0)
    })
  })

  it('reports unsupported_definition over missing_context for group holdouts without a key and bypassed feature enrollment', async () => {
    setup({
      flags: [
        {
          id: 1,
          key: 'org-holdout-unsupported',
          active: true,
          filters: {
            aggregation_group_type_index: 0,
            holdout: { id: 727, exclusion_percentage: 20 },
            groups: [
              {
                properties: [
                  { key: 'tier', type: 'group', group_type_index: 0, operator: 'not_between', value: [1, 2] },
                ],
                rollout_percentage: 100,
              },
            ],
          },
        },
        {
          id: 2,
          key: 'beta-device-unsupported',
          active: true,
          bucketing_identifier: 'device_id',
          filters: {
            feature_enrollment: true,
            groups: [{ properties: [personFilter('not_between', [1, 2])], rollout_percentage: 100 }],
          },
        },
      ],
      group_type_mapping: { '0': 'organization' },
    })

    const result = await posthog.evaluateFlags('user', {
      flagKeys: ['org-holdout-unsupported', 'beta-device-unsupported'],
      personPropertyKeysKnownAbsent: ['$feature_enrollment/beta-device-unsupported'],
      onlyEvaluateLocally: true,
    })
    expect(result.unresolvedFlags).toEqual({
      'org-holdout-unsupported': 'unsupported_definition',
      'beta-device-unsupported': 'unsupported_definition',
    })
  })

  it('evaluates property filters before requiring $device_id on a device-bucketed person condition in a group flag', async () => {
    const personCondition = (operator: string, value: unknown): object => ({
      properties: [personFilter(operator, value)],
      rollout_percentage: 50,
      aggregation_group_type_index: null,
    })
    setup({
      flags: [
        {
          id: 1,
          key: 'org-person-device-mismatch',
          active: true,
          bucketing_identifier: 'device_id',
          filters: { aggregation_group_type_index: 0, groups: [personCondition('exact', 'pro')] },
        },
        {
          id: 2,
          key: 'org-person-device-unsupported',
          active: true,
          bucketing_identifier: 'device_id',
          filters: { aggregation_group_type_index: 0, groups: [personCondition('not_between', [1, 2])] },
        },
        {
          id: 3,
          key: 'org-person-device-match',
          active: true,
          bucketing_identifier: 'device_id',
          filters: { aggregation_group_type_index: 0, groups: [personCondition('exact', 'free')] },
        },
      ],
      group_type_mapping: { '0': 'organization' },
    })

    const result = await posthog.evaluateFlags('alice', {
      flagKeys: ['org-person-device-mismatch', 'org-person-device-unsupported', 'org-person-device-match'],
      groups: { organization: 'acme' },
      personProperties: { plan: 'free' },
      onlyEvaluateLocally: true,
    })
    expect(result.getFlag('org-person-device-mismatch')).toBe(false)
    expect(result.unresolvedFlags).toEqual({
      'org-person-device-unsupported': 'unsupported_definition',
      'org-person-device-match': 'missing_context',
    })
  })
})
