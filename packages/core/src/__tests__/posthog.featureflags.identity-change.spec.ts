import { PostHogPersistedProperty, PostHogRemoteConfig } from '@/types'
import { createTestClient, parseBody, waitForPromises, PostHogCoreTestClient } from '@/testing'

type FlagsRequest = {
  distinctId: string
  respond: (flags: Record<string, { enabled: boolean; payload?: string }>, extra?: Record<string, unknown>) => void
  fail: () => void
}

class RemoteConfigTrackingClient extends PostHogCoreTestClient {
  public onRemoteConfigCalls: PostHogRemoteConfig[] = []
  protected onRemoteConfig(response: PostHogRemoteConfig): void {
    this.onRemoteConfigCalls.push(response)
  }
}

describe('PostHog Feature Flags: identity change while a request is in flight', () => {
  let posthog: RemoteConfigTrackingClient
  let flagsRequests: FlagsRequest[]
  let configResponse: Record<string, unknown>

  beforeEach(() => {
    flagsRequests = []
    configResponse = { hasFeatureFlags: true, supportedCompression: ['gzip-js'] }
    const [, mocks] = createTestClient('TEST_API_KEY', { flushAt: 1 }, (mocks) => {
      mocks.fetch.mockImplementation((url, options) => {
        if (url.includes('/config')) {
          return Promise.resolve({
            status: 200,
            text: () => Promise.resolve('ok'),
            json: () => Promise.resolve(configResponse),
          })
        }
        if (!url.includes('/flags/?v=2')) {
          return Promise.resolve({
            status: 200,
            text: () => Promise.resolve('ok'),
            json: () => Promise.resolve({ status: 'ok' }),
          })
        }
        // Each flags request stays in flight until the test answers it.
        return new Promise((resolve) => {
          flagsRequests.push({
            distinctId: parseBody([url, options]).distinct_id,
            fail: () =>
              resolve({
                status: 503,
                text: () => Promise.resolve('unavailable'),
                json: () => Promise.resolve({ error: 'unavailable' }),
              }),
            respond: (flags, extra = {}) =>
              resolve({
                status: 200,
                text: () => Promise.resolve('ok'),
                json: () =>
                  Promise.resolve({
                    flags: Object.fromEntries(
                      Object.entries(flags).map(([key, { enabled, payload }], index) => [
                        key,
                        {
                          key,
                          enabled,
                          variant: undefined,
                          reason: { code: 'matched_condition', description: 'matched', condition_index: 0 },
                          metadata: { id: index + 1, version: 1, description: key, payload },
                        },
                      ])
                    ),
                    requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
                    ...extra,
                  }),
              }),
          })
        })
      })
    })
    posthog = new RemoteConfigTrackingClient(mocks, 'TEST_API_KEY', {
      disableCompression: true,
      flushAt: 1,
      featureFlagsRequestMaxRetries: 0,
    })
  })

  const expectNoStoredFlags = (): void => {
    expect(posthog.getFeatureFlags()).toBeUndefined()
    expect(posthog.getFeatureFlagPayloads()).toBeUndefined()
    expect(posthog.getFeatureFlagPayload('pre-reset-flag')).toBeUndefined()
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.FeatureFlagDetails)).toBeUndefined()
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.FlagsEndpointWasHit)).toBeFalsy()
  }

  it('discards the previous user’s flags when reset() runs before the response arrives', async () => {
    posthog.identify('user-a')
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)
    expect(flagsRequests[0].distinctId).toBe('user-a')

    posthog.reset()
    const anonymousId = posthog.getDistinctId()
    expect(anonymousId).not.toBe('user-a')
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)

    flagsRequests[0].respond({ 'pre-reset-flag': { enabled: true, payload: '{"account":"user-a"}' } })
    await waitForPromises()

    expect(flagsRequests).toHaveLength(2)
    expect(flagsRequests[1].distinctId).toBe(anonymousId)
    expect(listener).not.toHaveBeenCalled()
    expectNoStoredFlags()

    flagsRequests[1].respond({ 'public-banner': { enabled: true } })
    await waitForPromises()

    expect(posthog.getFeatureFlags()).toEqual({ 'public-banner': true })
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.FlagsEndpointWasHit)).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ 'public-banner': true })
  })

  it('discards the previous user’s flags when identify() switches to another user', async () => {
    posthog.identify('user-a')
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.identify('user-b')
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)
    flagsRequests[0].respond({ 'pre-reset-flag': { enabled: true, payload: '{"account":"user-a"}' } })
    await waitForPromises()

    expect(flagsRequests).toHaveLength(2)
    expect(flagsRequests[1].distinctId).toBe('user-b')
    expect(listener).not.toHaveBeenCalled()
    expectNoStoredFlags()

    flagsRequests[1].respond({ 'public-banner': { enabled: true } })
    await waitForPromises()

    expect(posthog.getFeatureFlags()).toEqual({ 'public-banner': true })
    expect(listener).toHaveBeenCalledWith({ 'public-banner': true })
  })

  it('discards pre-reset flags when the same user re-identifies before the response arrives', async () => {
    posthog.identify('user-a')
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.reset()
    posthog.identify('user-a')
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)

    flagsRequests[0].respond({ 'pre-reset-flag': { enabled: true } })
    await waitForPromises()

    expect(flagsRequests).toHaveLength(2)
    expect(listener).not.toHaveBeenCalled()
    expectNoStoredFlags()
  })

  it('discards pre-reset flags when reset() preserves AnonymousId', async () => {
    posthog.reloadFeatureFlags()
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)
    const distinctId = posthog.getDistinctId()

    posthog.reset([PostHogPersistedProperty.AnonymousId])
    expect(posthog.getDistinctId()).toBe(distinctId)
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)

    flagsRequests[0].respond({ 'pre-reset-flag': { enabled: true } })
    await waitForPromises()

    expect(flagsRequests).toHaveLength(2)
    expect(listener).not.toHaveBeenCalled()
    expectNoStoredFlags()
  })

  it('does not store requestError or notify onFeatureFlags when a pre-reset request fails', async () => {
    posthog.identify('user-a')
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.reset()
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)

    flagsRequests[0].fail()
    await waitForPromises()

    expect(flagsRequests).toHaveLength(2)
    expect(listener).not.toHaveBeenCalled()
    expectNoStoredFlags()
  })

  it('keeps session replay config and onRemoteConfig from a discarded response', async () => {
    await posthog.reloadRemoteConfigAsync()
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.identify('user-b')
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)
    flagsRequests[0].respond(
      { 'pre-reset-flag': { enabled: true } },
      { sessionRecording: { endpoint: '/s/' }, errorTracking: { autocaptureExceptions: true } }
    )
    await waitForPromises()

    expect(flagsRequests).toHaveLength(2)
    expect(listener).not.toHaveBeenCalled()
    expectNoStoredFlags()
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplay)).toEqual({ endpoint: '/s/' })
    expect(posthog.onRemoteConfigCalls).toHaveLength(1)
    expect(posthog.onRemoteConfigCalls[0]).toMatchObject({ errorTracking: { autocaptureExceptions: true } })
  })

  const getCachedRemoteConfigSessionRecording = (): PostHogRemoteConfig['sessionRecording'] =>
    posthog.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig)
      ?.sessionRecording

  it('applies the project replay off switch from a discarded response', async () => {
    configResponse = { ...configResponse, sessionRecording: { endpoint: '/s/', linkedFlag: 'record-me' } }
    await posthog.reloadRemoteConfigAsync()
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.identify('user-b')
    flagsRequests[0].respond({}, { sessionRecording: false, quotaLimited: ['recordings'] })
    await waitForPromises()

    // The queued identify() reload omits config=true, so the server omits sessionRecording.
    expect(flagsRequests).toHaveLength(2)
    flagsRequests[1].respond({})
    await waitForPromises()

    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplay)).toBeUndefined()
    expect(getCachedRemoteConfigSessionRecording()).toBe(false)
    expect(posthog.onRemoteConfigCalls).toHaveLength(1)
  })

  it('restores the cached replay config when a discarded response re-enables replay', async () => {
    configResponse = { ...configResponse, sessionRecording: { endpoint: '/s/', consoleLogRecordingEnabled: true } }
    await posthog.reloadRemoteConfigAsync()
    await waitForPromises()
    flagsRequests[0].respond({}, { sessionRecording: false })
    await waitForPromises()
    expect(getCachedRemoteConfigSessionRecording()).toBe(false)

    posthog.reloadFeatureFlags()
    await waitForPromises()
    expect(flagsRequests).toHaveLength(2)
    posthog.identify('user-b')
    flagsRequests[1].respond({}, { sessionRecording: { endpoint: '/s/' } })
    await waitForPromises()

    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplay)).toEqual({ endpoint: '/s/' })
    expect(getCachedRemoteConfigSessionRecording()).toEqual({ endpoint: '/s/', consoleLogRecordingEnabled: true })
  })

  it('resolves the caller of a discarded request with the queued reload for the new identity', async () => {
    const reload = posthog.reloadFeatureFlagsAsync()
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.identify('user-b')
    flagsRequests[0].respond({ 'pre-reset-flag': { enabled: true } })
    await waitForPromises()
    expect(flagsRequests).toHaveLength(2)
    expect(flagsRequests[1].distinctId).toBe('user-b')

    flagsRequests[1].respond({ 'b-flag': { enabled: true } })
    await expect(reload).resolves.toEqual({ 'b-flag': true })
  })

  // The identity change can land at any microtask relative to processing of the old response,
  // including before the queued reload has been registered.
  it.each(Array.from({ length: 20 }, (_, offset) => offset))(
    'never resolves the caller with undefined when identify() lands %i microtasks after the old response',
    async (offset) => {
      const reload = posthog.reloadFeatureFlagsAsync()
      await waitForPromises()
      expect(flagsRequests).toHaveLength(1)

      flagsRequests[0].respond({ 'pre-reset-flag': { enabled: true } })
      for (let i = 0; i < offset; i++) {
        await Promise.resolve()
      }
      posthog.identify('user-b')
      await waitForPromises()
      flagsRequests[1]?.respond({ 'b-flag': { enabled: true } })
      await waitForPromises()

      await expect(reload).resolves.toBeDefined()
    }
  )

  it('keeps the in-flight response when identify() repeats the current distinct id', async () => {
    posthog.identify('user-a')
    await waitForPromises()
    expect(flagsRequests).toHaveLength(1)

    posthog.identify('user-a')
    flagsRequests[0].respond({ 'staff-tools': { enabled: true } })
    await waitForPromises()

    expect(flagsRequests).toHaveLength(1)
    expect(posthog.getFeatureFlags()).toEqual({ 'staff-tools': true })
  })

  it('still stores the response when the identity has not changed', async () => {
    posthog.identify('user-a')
    await waitForPromises()
    const listener = vi.fn()
    posthog.onFeatureFlags(listener)

    flagsRequests[0].respond({ 'staff-tools': { enabled: true } })
    await waitForPromises()

    expect(flagsRequests).toHaveLength(1)
    expect(posthog.getFeatureFlags()).toEqual({ 'staff-tools': true })
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.FlagsEndpointWasHit)).toBe(true)
    expect(listener).toHaveBeenCalledWith({ 'staff-tools': true })
  })
})
