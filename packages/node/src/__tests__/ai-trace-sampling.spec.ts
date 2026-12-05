import { PostHog } from '@/entrypoints/index.node'
import { AI_TRACE_SAMPLE_RATE_ENV_VAR, fnv1a32, keepsAiTrace } from '@/ai-trace-sampling'

import { AI_CAPTURE_PATH, ANALYTICS_CAPTURE_PATH, captureEvents } from './utils'
import { V1WiringHarness } from './utils/v1-wiring'

describe('aiTraceSampleRate', () => {
  const harness = new V1WiringHarness()
  let warn: vi.SpyInstance

  const prepare = (posthog: PostHog, event: string, properties: Record<string, unknown>) =>
    posthog.prepareEventMessage({ distinctId: 'user-1', event, properties }).catch((reason) => reason)

  beforeEach(() => {
    vi.stubEnv(AI_TRACE_SAMPLE_RATE_ENV_VAR, '')
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    harness.useDefaultRouting()
  })

  afterEach(async () => {
    await harness.cleanup()
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it('hashes trace ids with FNV-1a 32-bit and keeps a trace when hash / 2^32 is below the rate', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5)
    expect(fnv1a32('a')).toBe(0xe40c292c)
    expect(fnv1a32('foobar')).toBe(0xbf9cf968)

    expect(keepsAiTrace('', 0.8)).toBe(true)
    expect(keepsAiTrace('foobar', 0.8)).toBe(true)
    expect(keepsAiTrace('a', 0.8)).toBe(false)
  })

  it('drops a whole trace before flag evaluation and beforeSend, and tags every kept event with the rate, replacing a value the caller set', async () => {
    const beforeSend = vi.fn((event) => event)
    const posthog = harness.makeClient({ aiTraceSampleRate: 0.8, beforeSend })

    posthog.captureAi({ distinctId: 'user-1', event: '$ai_generation', properties: { $ai_trace_id: 'a' } })
    await posthog.captureImmediate({
      distinctId: 'user-1',
      event: '$ai_span',
      properties: { $ai_trace_id: 'a' },
      sendFeatureFlags: true,
    })
    posthog.captureAi({
      distinctId: 'user-1',
      event: '$ai_generation',
      properties: { $ai_trace_id: 'foobar', $ai_trace_sample_rate: 0.5 },
    })
    await posthog.captureImmediate({
      distinctId: 'user-1',
      event: '$ai_span',
      properties: { $ai_trace_id: 'foobar' },
      sendFeatureFlags: true,
    })
    await posthog.flush()

    expect(beforeSend.mock.calls.map(([event]) => event.properties.$ai_trace_id)).toEqual(['foobar', 'foobar'])
    const delivered = [
      ...captureEvents(harness.fetch, AI_CAPTURE_PATH),
      ...captureEvents(harness.fetch, ANALYTICS_CAPTURE_PATH),
    ]
    expect(delivered.map((event: any) => [event.event, event.properties.$ai_trace_id])).toEqual([
      ['$ai_generation', 'foobar'],
      ['$ai_span', 'foobar'],
    ])
    expect(delivered.map((event: any) => event.properties.$ai_trace_sample_rate)).toEqual([0.8, 0.8])
    expect(harness.callsTo('/flags')).toHaveLength(1)
  })

  it('keeps non-$ai_ events and $ai_ events without a usable trace id untouched, even at rate 0', async () => {
    const posthog = harness.makeClient({ aiTraceSampleRate: 0 })

    const results = await Promise.all([
      prepare(posthog, 'checkout', { $ai_trace_id: 'a' }),
      prepare(posthog, '$ai_generation', {}),
      prepare(posthog, '$ai_generation', { $ai_trace_id: '  ' }),
      prepare(posthog, '$ai_generation', { $ai_trace_id: Object.create(null) }),
      prepare(posthog, '$ai_generation', { $ai_trace_id: 'a' }),
    ])

    expect(results.slice(0, 4).map((message) => message?.event)).toEqual([
      'checkout',
      '$ai_generation',
      '$ai_generation',
      '$ai_generation',
    ])
    expect(results.slice(0, 4).map((message) => '$ai_trace_sample_rate' in message.properties)).toEqual([
      false,
      false,
      false,
      false,
    ])
    expect(results[4]).toBeNull()
  })

  it('is off by default, reads the env var when the option is unset, and lets the option win over it', async () => {
    const unset = harness.makeClient()
    const kept = await prepare(unset, '$ai_generation', { $ai_trace_id: 'a' })
    expect('$ai_trace_sample_rate' in kept.properties).toBe(false)

    vi.stubEnv(AI_TRACE_SAMPLE_RATE_ENV_VAR, '0.8')
    const explicitUndefined = harness.makeClient({ aiTraceSampleRate: undefined })
    expect(await prepare(explicitUndefined, '$ai_generation', { $ai_trace_id: 'a' })).toBeNull()

    const optionWins = await prepare(harness.makeClient({ aiTraceSampleRate: 1 }), '$ai_generation', {
      $ai_trace_id: 'a',
    })
    expect('$ai_trace_sample_rate' in optionWins.properties).toBe(false)
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([
    ['an out-of-range option', { aiTraceSampleRate: 1.5 }, '', 'aiTraceSampleRate'],
    ['a NaN option', { aiTraceSampleRate: Number.NaN }, '', 'aiTraceSampleRate'],
    ['a non-numeric env var', {}, 'half', AI_TRACE_SAMPLE_RATE_ENV_VAR],
  ])('warns once and turns sampling off for %s', async (_name, options, envValue, source) => {
    vi.stubEnv(AI_TRACE_SAMPLE_RATE_ENV_VAR, envValue)
    const posthog = harness.makeClient(options)

    const first = await prepare(posthog, '$ai_generation', { $ai_trace_id: 'a' })
    await prepare(posthog, '$ai_span', { $ai_trace_id: 'a' })

    expect(first.properties.$ai_trace_id).toBe('a')
    expect('$ai_trace_sample_rate' in first.properties).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain(source)
  })
})
