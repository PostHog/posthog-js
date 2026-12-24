import * as payloads from '../extensions/mcp-payloads'
import { PostHogMCP } from '../index'
import { EventCapture, waitForCaptures } from './test-utils'

describe('input_required round sanitization', () => {
  let capture: EventCapture
  let posthog: PostHogMCP

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
    posthog = new PostHogMCP('phc_test', { host: 'http://localhost', flushAt: 1, fetchRetryCount: 0 })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await capture.stop()
    await posthog.shutdown()
  })

  /** The length of every string the round's sanitizers were handed. The spies call the real sanitizers. */
  function spyOnReads(): () => number[] {
    const spies = [
      vi.spyOn(payloads, 'sanitizeNameText'),
      vi.spyOn(payloads, 'sanitizeFreeText'),
      vi.spyOn(payloads, 'sanitizeFreeTextValue'),
    ]
    return () =>
      spies
        .flatMap((spy) => spy.mock.calls.map(([value]) => value))
        .flatMap((value) => (typeof value === 'string' ? [value.length] : []))
  }

  // Each bound is the property's limit plus the 1024 characters a pass reads past
  // it, so a match that crosses the limit is seen whole.
  it.each([
    ['answer keys', 256 + 1024, (value: string) => ({ inputResponses: { [`0 ${value}`]: { action: 'accept' } } })],
    ['request keys', 256 + 1024, (value: string) => ({ inputRequests: { [`0 ${value}`]: { method: 'm' } } })],
    ['methods', 256 + 1024, (value: string) => ({ inputRequests: { k: { method: value } } })],
    [
      'messages',
      2048 + 1024,
      (value: string) => ({ inputRequests: { k: { method: 'elicitation/create', params: { message: value } } } }),
    ],
  ])('sanitizes no more of 1 MB of %s than its limit and the scan margin', async (_kind, maxRead, build) => {
    const reads = spyOnReads()
    posthog.captureInputRequired({ toolName: 'connect', ...build('a1 2 3-4 '.repeat(110_000)) })
    await waitForCaptures()

    expect(Math.max(...reads())).toBeLessThanOrEqual(maxRead)
  })
})
