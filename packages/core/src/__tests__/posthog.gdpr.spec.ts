import { PostHogPersistedProperty } from '@/types'
import { createTestClient, PostHogCoreTestClient, PostHogCoreTestClientMocks } from '@/testing'

describe('PostHog Core', () => {
  let posthog: PostHogCoreTestClient
  let mocks: PostHogCoreTestClientMocks

  vi.useFakeTimers()

  beforeEach(() => {
    ;[posthog, mocks] = createTestClient('TEST_API_KEY', { flushAt: 5 })
  })

  describe('optOut', () => {
    it('should be optedIn by default', async () => {
      expect(posthog.optedOut).toEqual(false)
    })

    it('should be able to init disabled', async () => {
      ;[posthog, mocks] = createTestClient('TEST_API_KEY', { defaultOptIn: false })
      expect(posthog.optedOut).toEqual(true)
    })

    it('should opt in/out when called', async () => {
      ;[posthog, mocks] = createTestClient('TEST_API_KEY', { defaultOptIn: false })
      posthog.optOut()
      expect(posthog.optedOut).toEqual(true)
      posthog.optIn()
      expect(posthog.optedOut).toEqual(false)
    })

    it('should persist enabled state when called', async () => {
      ;[posthog, mocks] = createTestClient('TEST_API_KEY', { defaultOptIn: false })
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.OptedOut)).toEqual(undefined)
      posthog.optOut()
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.OptedOut)).toEqual(true)
      posthog.optIn()
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.OptedOut)).toEqual(false)
    })

    it('should report the opt-out state from isOptOut()', async () => {
      expect(posthog.isOptOut()).toEqual(false)
      posthog.optOut()
      expect(posthog.isOptOut()).toEqual(true)
      posthog.optIn()
      expect(posthog.isOptOut()).toEqual(false)
    })

    it('should report an initial opt-out from isOptOut()', async () => {
      ;[posthog, mocks] = createTestClient('TEST_API_KEY', { defaultOptIn: false })
      expect(posthog.isOptOut()).toEqual(true)
    })

    it('should report a persisted opt-out from isOptOut()', async () => {
      ;[posthog, mocks] = createTestClient('TEST_API_KEY', {}, (mocks) => {
        mocks.storage.setItem(PostHogPersistedProperty.OptedOut, true)
      })

      expect(posthog.isOptOut()).toEqual(true)
    })

    it('should start in the correct state', async () => {
      ;[posthog, mocks] = createTestClient('TEST_API_KEY', { defaultOptIn: false }, (mocks) => {
        mocks.storage.setItem(PostHogPersistedProperty.OptedOut, true)
      })

      expect(posthog.optedOut).toEqual(true)
    })
  })
})
