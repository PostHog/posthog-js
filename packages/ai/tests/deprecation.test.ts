import { MockInstance, vi } from 'vitest'
import { resetDeprecationWarnings, warnDeprecatedOnce } from '../src/deprecation'

describe('warnDeprecatedOnce', () => {
  const replacement = 'wrapOpenAI(new OpenAI(options), { posthog })'
  let warn: MockInstance

  beforeEach(() => {
    resetDeprecationWarnings()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => warn.mockRestore())

  it('warns once per class with the exact message', () => {
    warnDeprecatedOnce('PostHogOpenAI', replacement)
    warnDeprecatedOnce('PostHogOpenAI', replacement)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      '[PostHog AI] PostHogOpenAI is deprecated and will be removed in the next major version. Wrap your own client instead: wrapOpenAI(new OpenAI(options), { posthog }).'
    )
  })

  it('warns again for a different class', () => {
    warnDeprecatedOnce('PostHogOpenAI', replacement)
    warnDeprecatedOnce('PostHogAnthropic', 'wrapAnthropic(new Anthropic(options), { posthog })')
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('warns again after a reset', () => {
    warnDeprecatedOnce('PostHogOpenAI', replacement)
    resetDeprecationWarnings()
    warnDeprecatedOnce('PostHogOpenAI', replacement)
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
