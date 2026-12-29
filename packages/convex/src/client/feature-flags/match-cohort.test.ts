import { describe, expect, test } from 'vitest'
import { LocalFeatureFlagEvaluator } from './evaluator.js'
import type { FlagProperty, PropertyGroup } from './types.js'

const cohorts: Record<string, PropertyGroup> = {
  free: { type: 'AND', values: [{ key: 'plan', value: 'free', operator: 'exact', type: 'person' }] },
  'not-free': { type: 'AND', values: [{ key: 'id', value: 'free', operator: 'not_in', type: 'cohort' }] },
  'negated-free': { type: 'AND', values: [{ key: 'id', value: 'free', type: 'cohort', negation: true }] },
  'negated-not-free': {
    type: 'AND',
    values: [{ key: 'id', value: 'free', operator: 'not_in', type: 'cohort', negation: true }],
  },
}

function evaluatorFor(property: Partial<FlagProperty>): LocalFeatureFlagEvaluator {
  return new LocalFeatureFlagEvaluator({
    flags: [
      {
        id: 1,
        name: 'beta',
        key: 'beta',
        deleted: false,
        active: true,
        rollout_percentage: null,
        ensure_experience_continuity: false,
        experiment_set: [],
        filters: {
          groups: [
            {
              properties: [{ key: 'id', type: 'cohort', value: 'free', ...property }],
              rollout_percentage: 100,
            },
          ],
        },
      },
    ],
    groupTypeMapping: {},
    cohorts,
  })
}

describe('cohort operators', () => {
  test.each([
    { name: 'no operator', property: {}, free: true, pro: false },
    { name: 'in', property: { operator: 'in' }, free: true, pro: false },
    { name: 'not_in', property: { operator: 'not_in' }, free: false, pro: true },
    // `/flags` ignores `negation` on a flag's own cohort conditions and applies it only inside a cohort.
    { name: 'not_in and ignores negation', property: { operator: 'not_in', negation: true }, free: false, pro: true },
    { name: 'in and ignores negation', property: { operator: 'in', negation: true }, free: true, pro: false },
    { name: 'not_in inside a cohort', property: { value: 'not-free', operator: 'in' }, free: false, pro: true },
    { name: 'negation inside a cohort', property: { value: 'negated-free', operator: 'in' }, free: false, pro: true },
    {
      name: 'a negated not_in inside a cohort',
      property: { value: 'negated-not-free', operator: 'in' },
      free: true,
      pro: false,
    },
  ])('applies $name', async ({ property, free, pro }) => {
    const evaluator = evaluatorFor(property)

    expect(await evaluator.getFeatureFlag('beta', 'user', {}, { plan: 'free' })).toBe(free)
    expect(await evaluator.getFeatureFlag('beta', 'user', {}, { plan: 'pro' })).toBe(pro)
  })

  test('leaves not_in unresolved when the person property is missing', async () => {
    expect(await evaluatorFor({ operator: 'not_in' }).getFeatureFlag('beta', 'user')).toBeUndefined()
  })

  test('leaves not_in unresolved when the cohort is missing', async () => {
    const evaluator = evaluatorFor({ value: 'static-cohort', operator: 'not_in' })

    expect(await evaluator.getFeatureFlag('beta', 'user', {}, { plan: 'free' })).toBeUndefined()
  })
})
