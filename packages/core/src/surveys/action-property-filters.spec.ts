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
})
