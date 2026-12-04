import { PostHogPersistedProperty } from '@/types'
import { createTestClient, PostHogCoreTestClient, PostHogCoreTestClientMocks } from '@/testing'

describe('PostHog Core', () => {
  let posthog: PostHogCoreTestClient
  let mocks: PostHogCoreTestClientMocks

  vi.useFakeTimers()
  vi.setSystemTime(new Date('2022-01-01T12:00:00'))

  beforeEach(() => {
    ;[posthog, mocks] = createTestClient('TEST_API_KEY', { flushAt: 1 })
  })

  describe('sessions', () => {
    it('should create a sessionId if not set', () => {
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toEqual(undefined)
      posthog.capture('test')
      expect(mocks.storage.setItem).toHaveBeenCalledWith(PostHogPersistedProperty.SessionId, expect.any(String))
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toEqual(expect.any(String))
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp)).toEqual(Date.now())
    })

    it('should re-use existing sessionId', () => {
      posthog.setPersistedProperty(PostHogPersistedProperty.SessionId, 'test-session-id')
      const now = Date.now()
      posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, now)
      posthog.setPersistedProperty(PostHogPersistedProperty.SessionStartTimestamp, now)
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toEqual('test-session-id')
    })

    it('should generate new sessionId if expired', () => {
      vi.setSystemTime(new Date('2022-01-01T12:00:00'))
      posthog.capture('test')
      const sessionId = posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)

      // Check 29 minutes later
      vi.setSystemTime(new Date('2022-01-01T12:29:00'))
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toEqual(sessionId)

      // Check another 29 minutes later
      vi.setSystemTime(new Date('2022-01-01T12:58:00'))
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toEqual(sessionId)

      // Check more than 30 minutes later
      vi.setSystemTime(new Date('2022-01-01T13:30:00'))
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).not.toEqual(sessionId)
    })

    it('stores the session timestamp at most once every 5 seconds', () => {
      const timestampWrites = (): number[] =>
        mocks.storage.setItem.mock.calls
          .filter(([key]: [string]) => key === PostHogPersistedProperty.SessionLastTimestamp)
          .map(([, value]: [string, number]) => value)

      vi.setSystemTime(new Date('2022-01-01T12:00:00'))
      posthog.capture('test')
      vi.setSystemTime(new Date('2022-01-01T12:00:01'))
      posthog.capture('test')
      vi.setSystemTime(new Date('2022-01-01T12:00:04'))
      posthog.capture('test')
      expect(timestampWrites()).toEqual([new Date('2022-01-01T12:00:00').getTime()])

      vi.setSystemTime(new Date('2022-01-01T12:00:05'))
      posthog.capture('test')
      expect(timestampWrites()).toEqual([
        new Date('2022-01-01T12:00:00').getTime(),
        new Date('2022-01-01T12:00:05').getTime(),
      ])
    })

    it('expires the session from the latest activity, not the stored timestamp', () => {
      vi.setSystemTime(new Date('2022-01-01T12:00:00'))
      posthog.capture('test')
      const sessionId = posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)
      vi.setSystemTime(new Date('2022-01-01T12:00:04'))
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp)).toEqual(
        new Date('2022-01-01T12:00:00').getTime()
      )

      // 30m02s after the stored timestamp, 29m58s after the latest activity
      vi.setSystemTime(new Date('2022-01-01T12:30:02'))
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toEqual(sessionId)

      vi.setSystemTime(new Date('2022-01-01T13:00:03'))
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).not.toEqual(sessionId)
    })

    it('uses a session timestamp stored by someone else over the in-memory activity', () => {
      vi.setSystemTime(new Date('2022-01-01T12:00:00'))
      posthog.capture('test')
      const sessionId = posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)
      vi.setSystemTime(new Date('2022-01-01T12:00:04'))
      posthog.capture('test')

      posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 31 * 60 * 1000)
      posthog.capture('test')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).not.toEqual(sessionId)
    })

    it('should reset sessionId if called', () => {
      posthog.capture('test')
      const sessionId = posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)

      posthog.resetSessionId()
      posthog.capture('test2')
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).not.toEqual(sessionId)
    })
  })
})
