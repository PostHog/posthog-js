import { getActionStepPropertyFilters } from './property-matching'

describe('action step property filters', () => {
  it('leaves steps without properties unrestricted', () => {
    expect(getActionStepPropertyFilters(undefined)).toBeUndefined()
    expect(getActionStepPropertyFilters([])).toBeUndefined()
  })

  it('converts arrays, scalars, and null using the event filter format', () => {
    const filters = getActionStepPropertyFilters([
      { key: 'plan', value: ['premium', 2, false] },
      { key: 'amount', value: 10, operator: 'gt' },
      { key: 'coupon', value: null },
    ])

    expect(filters).toEqual({
      plan: { values: ['premium', '2', 'false'], operator: 'exact' },
      amount: { values: ['10'], operator: 'gt' },
      coupon: { values: [], operator: 'exact' },
    })
  })
})
