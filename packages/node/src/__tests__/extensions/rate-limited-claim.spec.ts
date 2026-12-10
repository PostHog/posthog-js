import { PostHog } from '@/entrypoints/index.node'
import { resetExceptionAutocapture } from '@/extensions/error-tracking/autocapture'
import { sentEvents as sentEventsFrom, v1Response } from '../utils'

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

describe('a rate-limited automatic capture', () => {
  let posthog: PostHog

  beforeEach(() => {
    mockedFetch.mockClear()
    mockedFetch.mockImplementation(() => Promise.resolve(v1Response()) as any)
    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      fetchRetryCount: 0,
      disableCompression: true,
      flushAt: 1,
      flushInterval: 0,
      enableExceptionAutocapture: true,
    })
  })

  afterEach(async () => {
    await posthog.shutdown()
    resetExceptionAutocapture()
  })

  const exceptions = async (): Promise<any[]> => {
    await posthog.shutdown()
    return sentEventsFrom(mockedFetch as any).filter((event) => event.event === '$exception')
  }

  it('does not stop the app from capturing the same error', async () => {
    const error = new Error('boom')
    vi.spyOn((posthog as any).errorTracking, 'isRateLimited').mockReturnValue(true)

    await posthog._captureIntegrationException(error, async (admit) => (admit({}) ? ({} as any) : undefined), {
      automatic: true,
    })
    posthog.captureException(error, 'user-42')

    const sent = await exceptions()
    expect(sent).toHaveLength(1)
    expect(sent[0].distinct_id).toBe('user-42')
  })

  it('still skips the app capture of an error that was sent', async () => {
    const error = new Error('boom')

    await posthog._captureIntegrationException(
      error,
      async (admit) => {
        admit({})
        return { event: '$exception', distinctId: 'auto', properties: {} } as any
      },
      { automatic: true }
    )
    posthog.captureException(error, 'user-42')

    const sent = await exceptions()
    expect(sent).toHaveLength(1)
    expect(sent[0].distinct_id).toBe('auto')
  })
})
