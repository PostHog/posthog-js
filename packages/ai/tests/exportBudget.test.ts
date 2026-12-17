import type { ReadableSpan } from '@opentelemetry/sdk-trace-base'

import { MAX_PENDING_EXPORT_BYTES } from '../src/otel/constants'
import { PendingExportBudget } from '../src/otel/exportBudget'

const span = (name: string): ReadableSpan => ({ name }) as unknown as ReadableSpan

describe('PendingExportBudget', () => {
  it('admits one span over the byte limit when nothing else is pending', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const budget = new PendingExportBudget(2048)

    expect(budget.admit(span('huge'), MAX_PENDING_EXPORT_BYTES + 1)).toBe(true)
    expect(budget.admit(span('next'), 1)).toBe(false)

    warnSpy.mockRestore()
  })
})
