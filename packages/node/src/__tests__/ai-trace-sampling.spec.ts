import { PostHog } from '@/entrypoints/index.node'
import { AI_TRACE_SAMPLE_RATE_ENV_VAR, keepsAiTrace } from '@/ai-trace-sampling'

import { AI_CAPTURE_PATH, ANALYTICS_CAPTURE_PATH, captureEvents } from './utils'
import { V1WiringHarness } from './utils/v1-wiring'

describe('aiTraceSampleRate', () => {
  const harness = new V1WiringHarness()
  let warn: vi.SpyInstance

  const prepare = (posthog: PostHog, event: string, properties: Record<string, unknown>) =>
    posthog.prepareEventMessage({ distinctId: 'user-1', event, properties }).catch((reason) => reason)

  const delivered = () => [
    ...captureEvents(harness.fetch, AI_CAPTURE_PATH),
    ...captureEvents(harness.fetch, ANALYTICS_CAPTURE_PATH),
  ]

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

  // Positions from posthog-python's `_hash("ai_trace", trace_id)`, the flag bucketing hash.
  it.each([
    ['', 0.3888410626432094],
    ['trace-0', 0.13222340237928346],
    ['trace-uuid-12345', 0.9059144524215672],
    ['550e8400-e29b-41d4-a716-446655440000', 0.5156508395134218],
    ['tracé-🚀', 0.5549992106389113],
    ['trace-\ud800-id', 0.23614503487611166],
  ])('keeps %j exactly when the rate is above its shared cross-SDK hash', async (traceId, position) => {
    expect(await keepsAiTrace(traceId, position - 1e-12)).toBe(false)
    expect(await keepsAiTrace(traceId, position + 1e-12)).toBe(true)
  })

  it('keeps about the configured share of sequential trace ids', async () => {
    const kept = async (n: number) => {
      const ids = Array.from({ length: n }, (_, i) => `trace-${i}`)
      const keeps = await Promise.all(ids.map((id) => keepsAiTrace(id, 0.1)))
      return keeps.filter(Boolean).length
    }
    expect(await kept(100)).toBe(14)
    expect(await kept(1000)).toBe(102)
  })

  it('samples a trace id from withContext()', async () => {
    const posthog = harness.makeClient({ aiTraceSampleRate: 0.8 })
    posthog.withContext({ distinctId: 'u', properties: { $ai_trace_id: 'a' } }, () => {
      posthog.captureAi({ event: '$ai_generation', properties: {} } as any)
    })
    posthog.withContext({ distinctId: 'u', properties: { $ai_trace_id: 'foobar' } }, () => {
      posthog.captureAi({ event: '$ai_generation', properties: {} } as any)
    })
    await posthog.flush()
    expect(delivered().map((e: any) => [e.properties.$ai_trace_id, e.properties.$ai_trace_sample_rate])).toEqual([
      ['foobar', 0.8],
    ])
  })

  it('samples a trace id from register()', async () => {
    const posthog = harness.makeClient({ aiTraceSampleRate: 0.8 })
    await posthog.register({ $ai_trace_id: 'a' })
    posthog.captureAi({ distinctId: 'u', event: '$ai_generation', properties: {} })
    await posthog.flush()
    expect(delivered()).toEqual([])
  })

  it('does not fall back to a context trace id when the call sets $ai_trace_id to null', async () => {
    const posthog = harness.makeClient({ aiTraceSampleRate: 0.8 })
    posthog.withContext({ distinctId: 'u', properties: { $ai_trace_id: 'a' } }, () => {
      posthog.captureAi({ event: '$ai_generation', properties: { $ai_trace_id: null } } as any)
    })
    await posthog.flush()
    expect(delivered().map((e: any) => '$ai_trace_sample_rate' in e.properties)).toEqual([false])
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
      prepare(posthog, '$ai_generation', { $ai_trace_id: 0 }),
      prepare(posthog, '$ai_generation', { $ai_trace_id: 1.5 }),
      prepare(posthog, '$ai_generation', { $ai_trace_id: true }),
      prepare(posthog, '$ai_generation', { $ai_trace_id: 'a' }),
    ])

    const kept = results.slice(0, -1)
    expect(kept.map((message) => message?.event)).toEqual(['checkout', ...Array(6).fill('$ai_generation')])
    expect(kept.map((message) => '$ai_trace_sample_rate' in message.properties)).toEqual(Array(7).fill(false))
    expect(results.at(-1)).toBeNull()
  })

  it('is off by default, reads the env var when the option is unset, and lets the option win over it', async () => {
    const unset = harness.makeClient()
    const kept = await prepare(unset, '$ai_generation', { $ai_trace_id: 'a' })
    expect('$ai_trace_sample_rate' in kept.properties).toBe(false)

    for (const decimal of [' .8 ', '8e-1', '+0.80']) {
      vi.stubEnv(AI_TRACE_SAMPLE_RATE_ENV_VAR, decimal)
      expect(await prepare(harness.makeClient(), '$ai_generation', { $ai_trace_id: 'a' })).toBeNull()
    }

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
    ['a hex env var', {}, '0x0', AI_TRACE_SAMPLE_RATE_ENV_VAR],
    ['a binary env var', {}, '0b1', AI_TRACE_SAMPLE_RATE_ENV_VAR],
    ['an octal env var', {}, '0o1', AI_TRACE_SAMPLE_RATE_ENV_VAR],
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
