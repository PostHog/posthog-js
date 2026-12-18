import {
  AI_MAX_EVENT_BYTES_CEILING,
  AI_STARTING_MAX_EVENT_BYTES,
  AiEventCap,
  resolveAiMaxEventBytes,
} from './ai-event-cap'

describe('AiEventCap', () => {
  it('starts at the configured cap, or the starting cap when none is configured', () => {
    expect(new AiEventCap(undefined, vi.fn()).limit()).toBe(AI_STARTING_MAX_EVENT_BYTES)
    expect(new AiEventCap(30_000_000, vi.fn()).limit()).toBe(30_000_000)
  })

  it.each(['', '12MB', '-1', '0', '999999', '48000001', '1e7', 999_999, 48_000_001, 5_000_000.5, null, undefined])(
    'ignores %j as a cap',
    (value) => {
      const cap = new AiEventCap(undefined, vi.fn())
      cap.observe(value)
      expect(cap.learned).toBeUndefined()
      expect(cap.limit()).toBe(AI_STARTING_MAX_EVENT_BYTES)
    }
  )

  it('learns a cap from a header string or a drop limit, and keeps the smaller of it and the configured cap', () => {
    const cap = new AiEventCap(20_000_000, vi.fn())
    cap.observe('5000000')
    expect(cap.learned).toBe(5_000_000)
    expect(cap.limit()).toBe(5_000_000)
    cap.observe(48_000_000)
    expect(cap.learned).toBe(48_000_000)
    expect(cap.limit()).toBe(20_000_000)
  })

  it('warns once, naming both numbers, when a learned cap is below the configured cap', () => {
    const warn = vi.fn()
    const cap = new AiEventCap(30_000_000, warn)
    cap.observe(40_000_000)
    cap.observe(12_000_000)
    cap.observe(5_000_000)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('30000000')
    expect(warn.mock.calls[0][0]).toContain('12000000')
  })
})

describe('resolveAiMaxEventBytes', () => {
  it.each([
    [undefined, undefined, false],
    [null, undefined, false],
    [1, 1, false],
    [1234.9, 1234, false],
    [AI_MAX_EVENT_BYTES_CEILING, AI_MAX_EVENT_BYTES_CEILING, false],
    [AI_MAX_EVENT_BYTES_CEILING + 1, AI_MAX_EVENT_BYTES_CEILING, true],
    [Infinity, AI_MAX_EVENT_BYTES_CEILING, true],
    [0, undefined, true],
    [-1, undefined, true],
    [-Infinity, undefined, true],
    [NaN, undefined, true],
    ['5000000', undefined, true],
  ])('resolves %j to %j', (value, expected, logged) => {
    const log = vi.fn()
    expect(resolveAiMaxEventBytes(value, log)).toBe(expected)
    expect(log).toHaveBeenCalledTimes(logged ? 1 : 0)
  })
})
