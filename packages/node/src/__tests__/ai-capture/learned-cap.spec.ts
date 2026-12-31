import { CaptureError, PostHog } from '@/entrypoints/index.node'

import { AI_CAPTURE_PATH, v413Response } from '../utils'
import { V1WiringHarness, routeByUrl } from '../utils/v1-wiring'

vi.mock('../../version', () => ({ version: '1.2.3' }))

const CONTENT_PROPERTIES = [
  '$ai_input',
  '$ai_output',
  '$ai_output_choices',
  '$ai_input_state',
  '$ai_output_state',
  '$ai_tools',
]

function aiResponse(
  status = 200,
  { results = {}, cap }: { results?: Record<string, unknown>; cap?: string } = {}
): any {
  const body = JSON.stringify({ results })
  return {
    status,
    text: () => Promise.resolve(body),
    json: () => Promise.resolve(JSON.parse(body)),
    // Lower case on purpose: the header is read case-insensitively.
    headers: new Headers(cap === undefined ? {} : { 'posthog-max-event-bytes': cap }),
    body: null,
  }
}

const tooBig = (limit: number, size: number): Record<string, unknown> => ({
  result: 'drop',
  details: 'ai_event_too_big',
  limit,
  size,
})

describe('AI event cap learned from capture (Node SDK)', () => {
  const harness = new V1WiringHarness()
  let onError: vi.Mock

  /** Answers AI requests with `responses` in order, then with plain 200s. */
  const answerAi = (...responses: any[]): void => {
    harness.fetch.mockImplementation((url: any) =>
      Promise.resolve(String(url).includes(AI_CAPTURE_PATH) ? (responses.shift() ?? aiResponse()) : routeByUrl(url))
    )
  }

  const makeClient = (options: Record<string, unknown> = {}): PostHog => {
    const posthog = harness.makeClient(options)
    posthog.on('error', onError)
    return posthog
  }

  const captureOfSize = (posthog: PostHog, bytes: number, event = '$ai_generation'): string =>
    posthog.captureAi({
      distinctId: 'user-1',
      event,
      properties: { $ai_model: 'model-a', $ai_input: 'x'.repeat(bytes), $ai_output_choices: [{ role: 'assistant' }] },
    })!

  /** Flushes one small event answered with `response`, so the client reads its header. */
  const learnFrom = async (posthog: PostHog, response: any): Promise<void> => {
    answerAi(response)
    posthog.captureAi({ distinctId: 'user-1', event: '$ai_span', properties: {} })
    await posthog.flush()
  }

  const sentAiEvents = (): any[] =>
    harness.callsTo(AI_CAPTURE_PATH).flatMap(([, options]) => JSON.parse(options.body).batch)

  const sentCopiesOf = (uuid: string): any[] => sentAiEvents().filter((event) => event.uuid === uuid)

  const sentBatches = (): string[][] =>
    harness
      .callsTo(AI_CAPTURE_PATH)
      .map(([, options]) => JSON.parse(options.body).batch.map((event: any) => event.uuid))

  const hasContent = (event: any): boolean => '$ai_input' in event.properties

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    onError = vi.fn()
    harness.useDefaultRouting()
  })

  afterEach(async () => {
    await harness.cleanup()
    vi.clearAllMocks()
  })

  it('starts at 12000000 bytes and raises the limit to a larger cap from capture', async () => {
    const posthog = makeClient()
    const before = captureOfSize(posthog, 12_500_000)
    await learnFrom(posthog, aiResponse(200, { cap: '13000000' }))

    const after = captureOfSize(posthog, 12_500_000)
    await posthog.flush()

    expect(sentCopiesOf(before).map(hasContent)).toEqual([false])
    expect(sentCopiesOf(after).map(hasContent)).toEqual([true])
    expect(onError).not.toHaveBeenCalled()
  })

  it('lowers the limit to a smaller cap from capture, stripping a larger event before sending it', async () => {
    const posthog = makeClient()
    await learnFrom(posthog, aiResponse(200, { cap: '5000000' }))

    const uuid = captureOfSize(posthog, 6_000_000)
    await posthog.flush()

    const [sent] = sentCopiesOf(uuid)
    expect(sentCopiesOf(uuid)).toHaveLength(1)
    expect(hasContent(sent)).toBe(false)
    expect(sent.properties.$ai_content_removal_reason).toBe('event_too_large')
    expect(sent.properties.$ai_event_bytes_before_removal).toBeGreaterThan(6_000_000)
  })

  it('learns the cap from an HTTP 503 response and keeps the batch for the next flush', async () => {
    const posthog = makeClient()
    await learnFrom(posthog, aiResponse(503, { cap: '5000000' }))

    // A retryable status now defers the batch instead of losing it, so nothing is reported.
    expect(onError).not.toHaveBeenCalled()

    const uuid = captureOfSize(posthog, 6_000_000)
    await posthog.flush()
    expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
  })

  it.each([400, 402])('learns the cap from an HTTP %s response and handles the error as before', async (status) => {
    const posthog = makeClient()
    await learnFrom(posthog, aiResponse(status, { cap: '5000000' }))

    expect(onError).toHaveBeenCalledTimes(1)
    const error = onError.mock.calls[0][0] as CaptureError
    expect(error).toBeInstanceOf(CaptureError)
    expect((error.cause as Error).message).toContain(`HTTP ${status}`)

    const uuid = captureOfSize(posthog, 6_000_000)
    await posthog.flush()
    expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
  })

  it.each(['', '12MB', '-1', '0', '999999', '48000001', '1e7'])('ignores a malformed cap %j', async (cap) => {
    const posthog = makeClient()
    await learnFrom(posthog, aiResponse(200, { cap: '13000000' }))
    await learnFrom(posthog, aiResponse(200, { cap }))

    const under = captureOfSize(posthog, 12_500_000)
    const over = captureOfSize(posthog, 13_500_000)
    await posthog.flush()

    expect(sentCopiesOf(under).map(hasContent)).toEqual([true])
    expect(sentCopiesOf(over).map(hasContent)).toEqual([false])
  })

  it('keeps the last learned cap when a response has no header', async () => {
    const posthog = makeClient()
    await learnFrom(posthog, aiResponse(200, { cap: '13000000' }))
    await learnFrom(posthog, aiResponse(200))

    const uuid = captureOfSize(posthog, 12_500_000)
    await posthog.flush()

    expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
  })

  it('keeps a captureAiMaxEventBytes below the learned cap, without a warning', async () => {
    const posthog = makeClient({ captureAiMaxEventBytes: 2_000_000 })
    await learnFrom(posthog, aiResponse(200, { cap: '12000000' }))

    const uuid = captureOfSize(posthog, 3_000_000)
    await posthog.flush()

    expect(sentCopiesOf(uuid).map(hasContent)).toEqual([false])
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining('captureAiMaxEventBytes'))
  })

  it('uses a captureAiMaxEventBytes above the starting cap until capture names a lower cap, warning once', async () => {
    const posthog = makeClient({ captureAiMaxEventBytes: 30_000_000 })
    const before = captureOfSize(posthog, 20_000_000)
    await posthog.flush()
    await learnFrom(posthog, aiResponse(200, { cap: '12000000' }))
    await learnFrom(posthog, aiResponse(200, { cap: '12000000' }))

    const after = captureOfSize(posthog, 20_000_000)
    await posthog.flush()

    expect(sentCopiesOf(before).map(hasContent)).toEqual([true])
    expect(sentCopiesOf(after).map(hasContent)).toEqual([false])
    const capWarnings = (console.warn as vi.Mock).mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes('captureAiMaxEventBytes'))
    expect(capWarnings).toEqual([
      "[PostHog] captureAiMaxEventBytes is 30000000 bytes but this project's cap is 12000000; larger AI events lose their content",
    ])
  })

  it.each([0, -5, 0.5, Number.NaN, '5000000'])(
    'treats a captureAiMaxEventBytes of %j as unset, with one log',
    async (option) => {
      const posthog = makeClient({ captureAiMaxEventBytes: option })
      const uuid = captureOfSize(posthog, 11_000_000)
      await posthog.flush()

      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true])
      expect(console.error).toHaveBeenCalledTimes(1)
      expect(console.error).toHaveBeenCalledWith(
        '[PostHog] captureAiMaxEventBytes must be an integer from 1 to 48000000; using the default.'
      )
    }
  )

  it('clamps a captureAiMaxEventBytes above 48000000 down to it, with one log', async () => {
    const posthog = makeClient({ captureAiMaxEventBytes: 50_000_000 })
    const under = captureOfSize(posthog, 47_000_000)
    const over = captureOfSize(posthog, 49_000_000)
    await posthog.flush()

    expect(sentCopiesOf(under).map(hasContent)).toEqual([true])
    expect(sentCopiesOf(over).map(hasContent)).toEqual([false])
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith(
      '[PostHog] captureAiMaxEventBytes must be an integer from 1 to 48000000; using 48000000.'
    )
  })

  it('strips a queued event against a newly learned cap from what was serialized, not later caller changes', async () => {
    const posthog = makeClient()
    const metadata = { step: 'first' }
    const timestamp = new Date('2026-01-02T03:04:05.000Z')
    posthog.captureAi({ distinctId: 'user-1', event: '$ai_span', properties: {} })
    const queued = posthog.captureAi({
      distinctId: 'user-1',
      event: '$ai_generation',
      properties: { $ai_input: 'x'.repeat(6_000_000), metadata },
      timestamp,
    })!
    let calls = 0
    harness.fetch.mockImplementation((url: any) => {
      if (!String(url).includes(AI_CAPTURE_PATH)) {
        return Promise.resolve(routeByUrl(url))
      }
      if (++calls === 1) {
        metadata.step = 'changed'
        timestamp.setUTCFullYear(2030)
        return Promise.resolve(aiResponse(200, { cap: '5000000' }))
      }
      return Promise.resolve(aiResponse())
    })
    await posthog.flush()

    const [sent] = sentCopiesOf(queued)
    expect(hasContent(sent)).toBe(false)
    expect(sent.properties.metadata).toEqual({ step: 'first' })
    expect(sent.timestamp).toBe('2026-01-02T03:04:05.000Z')
  })

  it('sizes a queued event against a cap learned from an earlier batch of the same flush', async () => {
    const posthog = makeClient()
    answerAi(aiResponse(200, { cap: '5000000' }))
    posthog.captureAi({ distinctId: 'user-1', event: '$ai_span', properties: {} })
    const queued = captureOfSize(posthog, 6_000_000)
    await posthog.flush()

    expect(harness.callsTo(AI_CAPTURE_PATH)).toHaveLength(2)
    expect(sentCopiesOf(queued).map(hasContent)).toEqual([false])
  })

  it('names the limit a queued event was over when it was dropped, though the limit changed later in the flush', async () => {
    const posthog = makeClient()
    answerAi(aiResponse(200, { cap: '5000000' }), aiResponse(200, { cap: '13000000' }))
    posthog.captureAi({ distinctId: 'user-1', event: '$ai_span', properties: {} })
    const dropped = posthog.captureAi({
      distinctId: 'user-1',
      event: '$ai_span',
      properties: { pad: 'x'.repeat(6_000_000) },
    })!
    posthog.captureAi({ distinctId: 'user-1', event: '$ai_span', properties: {} })
    await posthog.flush()

    expect(sentCopiesOf(dropped)).toEqual([])
    const [error] = onError.mock.calls.map(([captureError]) => captureError as CaptureError)
    expect(error.drops).toEqual([{ uuid: dropped, details: 'event too large' }])
    expect(error.message).toContain('properties larger than 5000000 bytes')
  })

  describe('an event capture refuses for its size', () => {
    it('is sent once more without its content, under the same uuid, and reported delivered', async () => {
      const posthog = makeClient()
      const onFlush = vi.fn()
      posthog.on('flush', onFlush)
      const uuid = captureOfSize(posthog, 11_000_000)
      answerAi(aiResponse(200, { results: { [uuid]: tooBig(10_000_000, 11_000_200) } }))
      await posthog.flush()

      const [first, resent] = sentCopiesOf(uuid)
      expect(sentCopiesOf(uuid)).toHaveLength(2)
      expect(hasContent(first)).toBe(true)
      for (const name of CONTENT_PROPERTIES) {
        expect(resent.properties).not.toHaveProperty(name)
      }
      expect(resent.properties).toMatchObject({
        $ai_model: 'model-a',
        $ai_content_removal_reason: 'event_too_large',
        $ai_event_bytes_before_removal: new TextEncoder().encode(JSON.stringify(first.properties)).length,
      })
      expect(onError).not.toHaveBeenCalled()
      expect(onFlush.mock.calls.flatMap(([messages]) => messages).map((message: any) => message.uuid)).toEqual([uuid])
      const warning = String((console.warn as vi.Mock).mock.calls.at(-1)?.[0])
      expect(warning).toMatch(/^\[PostHog\] Event \$ai_generation has \d+ bytes .* the 10000000 byte limit/)
      expect(warning).not.toContain('xxxx')

      const next = captureOfSize(posthog, 11_000_000)
      await posthog.flush()
      expect(sentCopiesOf(next).map(hasContent)).toEqual([false])
    })

    it('is resent from what was sent first, not from properties the caller changed since', async () => {
      const posthog = makeClient()
      const metadata = { step: 'first' }
      const uuid = posthog.captureAi({
        distinctId: 'user-1',
        event: '$ai_generation',
        properties: { $ai_input: 'x'.repeat(11_000_000), metadata },
      })!
      const refusal = aiResponse(200, { results: { [uuid]: tooBig(10_000_000, 11_000_200) } })
      harness.fetch.mockImplementation((url: any) => {
        if (!String(url).includes(AI_CAPTURE_PATH)) {
          return Promise.resolve(routeByUrl(url))
        }
        const first = metadata.step === 'first'
        metadata.step = 'changed'
        return Promise.resolve(first ? refusal : aiResponse())
      })
      await posthog.flush()

      const [first, resent] = sentCopiesOf(uuid)
      expect(first.properties.metadata).toEqual({ step: 'first' })
      expect(resent.properties.metadata).toEqual({ step: 'first' })
      expect(resent.timestamp).toEqual(first.timestamp)
    })

    it('is reported dropped when the resend is refused too, after exactly two sends', async () => {
      const posthog = makeClient()
      const uuid = captureOfSize(posthog, 11_000_000)
      const refusal = { results: { [uuid]: tooBig(10_000_000, 11_000_200) } }
      answerAi(aiResponse(200, refusal), aiResponse(200, refusal), aiResponse(200, refusal))
      await posthog.flush()

      expect(sentCopiesOf(uuid)).toHaveLength(2)
      expect(onError).toHaveBeenCalledTimes(1)
      expect((onError.mock.calls[0][0] as CaptureError).drops).toEqual([{ uuid, details: 'ai_event_too_big' }])
    })

    it('is reported dropped without a resend when it has no content to remove', async () => {
      const posthog = makeClient()
      const uuid = posthog.captureAi({ distinctId: 'user-1', event: '$ai_span', properties: { pad: 'x'.repeat(100) } })!
      answerAi(aiResponse(200, { results: { [uuid]: tooBig(50, 150) } }))
      await posthog.flush()

      expect(sentCopiesOf(uuid)).toHaveLength(1)
      expect((onError.mock.calls[0][0] as CaptureError).drops).toEqual([{ uuid, details: 'ai_event_too_big' }])
    })

    it('is reported dropped without a resend when it is still over the limit without its content', async () => {
      const posthog = makeClient()
      const uuid = posthog.captureAi({
        distinctId: 'user-1',
        event: '$ai_generation',
        properties: { $ai_input: 'x'.repeat(1_000_000), pad: 'y'.repeat(1_100_000) },
      })!
      answerAi(aiResponse(200, { results: { [uuid]: tooBig(1_000_000, 2_100_100) } }))
      await posthog.flush()

      expect(sentCopiesOf(uuid)).toHaveLength(1)
      expect((onError.mock.calls[0][0] as CaptureError).drops).toEqual([{ uuid, details: 'ai_event_too_big' }])
    })

    it('is sent once more without its content after a 413 for a request of only that event', async () => {
      const posthog = makeClient()
      const uuid = captureOfSize(posthog, 11_000_000)
      answerAi(v413Response())
      await posthog.flush()

      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true, false])
      expect(onError).not.toHaveBeenCalled()

      const next = captureOfSize(posthog, 11_000_000)
      await posthog.flush()
      expect(sentCopiesOf(next).map(hasContent)).toEqual([true])
    })

    it('halves the batch after a 413 for a request of several events', async () => {
      const posthog = makeClient()
      const uuids = [captureOfSize(posthog, 1000), captureOfSize(posthog, 1000)]
      answerAi(v413Response())
      await posthog.flush()

      expect(harness.callsTo(AI_CAPTURE_PATH)).toHaveLength(1)
      expect(onError).not.toHaveBeenCalled()

      await posthog.flush()
      expect(sentBatches()).toEqual([uuids, [uuids[0]], [uuids[1]]])
    })

    it('is resent with retries disabled', async () => {
      const posthog = makeClient({ captureMaxRetries: 0 })
      const uuid = captureOfSize(posthog, 1000)
      answerAi(aiResponse(200, { results: { [uuid]: tooBig(500, 1200) } }))
      await posthog.flush()

      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true, false])
      expect(onError).not.toHaveBeenCalled()
    })

    it.each([
      ['an ai_event_too_big drop', (uuid: string) => aiResponse(200, { results: { [uuid]: tooBig(500, 1200) } })],
      ['a 413 for one event', () => v413Response()],
    ])('spends no retry on the stripped resend after %s', async (_name, refusal) => {
      const posthog = makeClient({ captureMaxRetries: 1 })
      const uuid = captureOfSize(posthog, 1000)
      answerAi(refusal(uuid), aiResponse(503), aiResponse(200))
      const flushing = posthog.flush()
      await vi.advanceTimersByTimeAsync(5000)
      await flushing

      expect(sentCopiesOf(uuid).map(hasContent)).toEqual([true, false, false])
      expect(onError).not.toHaveBeenCalled()
    })

    it('is resent with the retry events the next flush takes, once the attempt budget is spent', async () => {
      const posthog = makeClient({ captureMaxRetries: 1 })
      const refused = captureOfSize(posthog, 1000)
      const retried = captureOfSize(posthog, 1000, '$ai_span')
      answerAi(
        aiResponse(503),
        aiResponse(200, { results: { [refused]: tooBig(500, 1200), [retried]: { result: 'retry' } } })
      )
      const flushing = posthog.flush()
      await vi.advanceTimersByTimeAsync(1000)
      await flushing

      // Neither is lost now: the spent budget hands both back for the next flush.
      expect(onError).not.toHaveBeenCalled()
      await posthog.flush()

      expect(sentBatches()).toEqual([
        [refused, retried],
        [refused, retried],
        [retried, refused],
      ])
      expect(sentCopiesOf(refused).map(hasContent)).toEqual([true, true, false])
    })

    it('rides along with retry events on the next attempt', async () => {
      const posthog = makeClient({ captureMaxRetries: 2 })
      const refused = captureOfSize(posthog, 1000)
      const retried = captureOfSize(posthog, 1000, '$ai_span')
      answerAi(aiResponse(200, { results: { [refused]: tooBig(500, 1200), [retried]: { result: 'retry' } } }))
      const flushing = posthog.flush()
      await vi.advanceTimersByTimeAsync(1000)
      await flushing

      const batches = harness
        .callsTo(AI_CAPTURE_PATH)
        .map(([, options]) => JSON.parse(options.body).batch.map((event: any) => event.uuid))
      expect(batches).toEqual([
        [refused, retried],
        [retried, refused],
      ])
      expect(onError).not.toHaveBeenCalled()
    })

    it('is resent by captureAiImmediate too', async () => {
      const posthog = makeClient()
      answerAi(v413Response())
      const uuid = await posthog.captureAiImmediate({
        distinctId: 'user-1',
        event: '$ai_generation',
        properties: { $ai_model: 'model-a', $ai_input: 'x'.repeat(1000) },
      })

      expect(sentCopiesOf(uuid!).map(hasContent)).toEqual([true, false])
      expect(onError).not.toHaveBeenCalled()
    })
  })
})
