import { matchActionStepProperties } from './property-matching'

describe('action step property matching', () => {
  it('leaves steps without properties unrestricted', () => {
    expect(matchActionStepProperties(undefined, undefined)).toBe(true)
    expect(matchActionStepProperties([], {})).toBe(true)
  })

  it('matches arrays and scalars using the event filter operators', () => {
    const properties = [
      { key: 'plan', value: ['premium', 2, false] },
      { key: 'amount', value: 10, operator: 'gt' as const },
    ]

    expect(matchActionStepProperties(properties, { plan: 2, amount: 11 })).toBe(true)
    expect(matchActionStepProperties(properties, { plan: 'free', amount: 11 })).toBe(false)
    expect(matchActionStepProperties([{ key: 'coupon', value: null }], { coupon: 'x' })).toBe(false)
  })

  it('requires every filter when a key repeats', () => {
    const range = [
      { key: 'amount', value: 10, operator: 'gt' as const },
      { key: 'amount', value: 100, operator: 'lt' as const },
    ]

    expect(matchActionStepProperties(range, { amount: 5 })).toBe(false)
    expect(matchActionStepProperties(range, { amount: 150 })).toBe(false)
    expect(matchActionStepProperties(range, { amount: 50 })).toBe(true)
  })

  it('supports the inclusive and presence operators the action editor offers', () => {
    const inclusive = [
      { key: 'amount', value: 100, operator: 'gte' as const },
      { key: 'amount', value: 200, operator: 'lte' as const },
    ]
    expect(matchActionStepProperties(inclusive, { amount: 100 })).toBe(true)
    expect(matchActionStepProperties(inclusive, { amount: '200' })).toBe(true)
    expect(matchActionStepProperties(inclusive, { amount: 99 })).toBe(false)
    expect(matchActionStepProperties(inclusive, { amount: 201 })).toBe(false)
    expect(matchActionStepProperties(inclusive, {})).toBe(false)

    const isSet = [{ key: 'coupon', operator: 'is_set' as const }]
    const isNotSet = [{ key: 'coupon', operator: 'is_not_set' as const }]
    expect(matchActionStepProperties(isSet, { coupon: '' })).toBe(true)
    expect(matchActionStepProperties(isSet, { coupon: null })).toBe(false)
    expect(matchActionStepProperties(isNotSet, {})).toBe(true)
    expect(matchActionStepProperties(isNotSet, { coupon: 'x' })).toBe(false)
  })
})
