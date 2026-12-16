import { PostHogPersistedProperty, PostHogRemoteConfig } from '@/types'
import { createTestClient, PostHogCoreTestClient, PostHogCoreTestClientMocks, waitForPromises } from '@/testing'

// Subclass to track onRemoteConfig calls
class TestClientWithRemoteConfig extends PostHogCoreTestClient {
  public onRemoteConfigCalls: PostHogRemoteConfig[] = []

  protected onRemoteConfig(response: PostHogRemoteConfig): void {
    this.onRemoteConfigCalls.push(response)
  }

  public async flagsConfigAsync(): Promise<void> {
    await this.flagsAsync({ sendAnonDistinctId: true, fetchConfig: true })
  }
}

const createTestClientWithRemoteConfig = (
  apiKey: string,
  options?: Parameters<typeof createTestClient>[1],
  setupMocks?: Parameters<typeof createTestClient>[2],
  storageCache?: Parameters<typeof createTestClient>[3]
): [TestClientWithRemoteConfig, PostHogCoreTestClientMocks] => {
  const [, mocks] = createTestClient(apiKey, options, setupMocks, storageCache)
  const client = new TestClientWithRemoteConfig(mocks, apiKey, { disableCompression: true, ...options })
  return [client, mocks]
}

describe('PostHog onRemoteConfig', () => {
  let posthog: TestClientWithRemoteConfig
  let mocks: PostHogCoreTestClientMocks

  vi.useFakeTimers()
  vi.setSystemTime(new Date('2022-01-01'))

  afterEach(async () => {
    await posthog.shutdown()
  })

  describe('when the remote config request fails', () => {
    it.each([
      ['loads feature flags', {}, 1],
      ['does not load feature flags with preloadFeatureFlags off', { preloadFeatureFlags: false }, 0],
      ['does not load feature flags with disableRemoteFeatureFlags on', { disableRemoteFeatureFlags: true }, 0],
    ])('%s', async (_name, options, flagsRequests) => {
      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        { flushAt: 1, fetchRetryCount: 0, ...options },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) =>
            Promise.resolve({
              status: url.includes('/flags/') ? 200 : 503,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve({ flags: {}, sessionRecording: false }),
            })
          )
        }
      )

      await posthog.reloadRemoteConfigAsync()
      await vi.runAllTimersAsync()

      expect(mocks.fetch.mock.calls.filter(([url]) => url.includes('/flags/'))).toHaveLength(flagsRequests)
      expect(posthog.onRemoteConfigCalls).toHaveLength(flagsRequests)
    })
  })

  describe('user-triggered reloadFeatureFlags', () => {
    it('does not fire onRemoteConfig on user-triggered reloadFeatureFlagsAsync', async () => {
      const flagsResponse = {
        flags: {},
        featureFlags: {},
        featureFlagPayloads: {},
        requestId: 'req-1',
        errorTracking: { autocaptureExceptions: true },
        capturePerformance: { network_timing: true, web_vitals: false },
        sessionRecording: { endpoint: '/s/', consoleLogRecordingEnabled: true },
      }

      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: false,
        },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) => {
            if (url.includes('/flags/')) {
              return Promise.resolve({
                status: 200,
                text: () => Promise.resolve('ok'),
                json: () => Promise.resolve(flagsResponse),
              })
            }
            return Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve({ status: 'ok' }),
            })
          })
        }
      )

      await posthog.reloadFeatureFlagsAsync()
      await waitForPromises()

      // User-triggered reloadFeatureFlagsAsync should NOT fire onRemoteConfig
      // Only the initial load via _remoteConfigAsync should trigger it
      expect(posthog.onRemoteConfigCalls).toHaveLength(0)
    })

    it('does not fire onRemoteConfig when flags request fails', async () => {
      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: false,
        },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) => {
            if (url.includes('/flags/')) {
              return Promise.resolve({
                status: 500,
                text: () => Promise.resolve('error'),
                json: () => Promise.resolve({ status: 'error' }),
              })
            }
            return Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve({ status: 'ok' }),
            })
          })
        }
      )

      await posthog.reloadFeatureFlagsAsync()
      await waitForPromises()

      expect(posthog.onRemoteConfigCalls).toHaveLength(0)
    })
  })

  describe('via remote config endpoint (no flags)', () => {
    it('fires onRemoteConfig from remote config when hasFeatureFlags is false', async () => {
      const remoteConfigResponse = {
        hasFeatureFlags: false,
        supportedCompression: ['gzip-js'],
        errorTracking: { autocaptureExceptions: true },
        capturePerformance: { network_timing: false },
        sessionRecording: false,
        surveys: false,
      }

      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: true,
          disableRemoteConfig: false,
        },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) => {
            if (url.includes('/config')) {
              return Promise.resolve({
                status: 200,
                text: () => Promise.resolve('ok'),
                json: () => Promise.resolve(remoteConfigResponse),
              })
            }
            return Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve({ status: 'ok' }),
            })
          })
        }
      )

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      expect(posthog.onRemoteConfigCalls).toHaveLength(1)
      expect(posthog.onRemoteConfigCalls[0]).toMatchObject({
        errorTracking: { autocaptureExceptions: true },
        capturePerformance: { network_timing: false },
      })
    })

    it('fires onRemoteConfig from remote config when preloadFeatureFlags is false', async () => {
      const remoteConfigResponse = {
        hasFeatureFlags: true,
        supportedCompression: ['gzip-js'],
        errorTracking: false,
        capturePerformance: false,
        sessionRecording: false,
        surveys: false,
      }

      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: false,
          disableRemoteConfig: false,
        },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) => {
            if (url.includes('/config')) {
              return Promise.resolve({
                status: 200,
                text: () => Promise.resolve('ok'),
                json: () => Promise.resolve(remoteConfigResponse),
              })
            }
            return Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve({ status: 'ok' }),
            })
          })
        }
      )

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      // Should fire from _remoteConfigAsync since preloadFeatureFlags is false (won't load flags)
      expect(posthog.onRemoteConfigCalls).toHaveLength(1)
      expect(posthog.onRemoteConfigCalls[0]).toMatchObject({
        errorTracking: false,
        capturePerformance: false,
      })
    })
  })

  describe('fires exactly once', () => {
    it('fires from flags path (not remote config path) when remote config triggers flag reload', async () => {
      const remoteConfigResponse = {
        hasFeatureFlags: true,
        supportedCompression: ['gzip-js'],
        errorTracking: { autocaptureExceptions: true },
        capturePerformance: { network_timing: true },
        sessionRecording: false,
        surveys: false,
      }

      const flagsResponse = {
        flags: {},
        featureFlags: {},
        featureFlagPayloads: {},
        requestId: 'req-flags',
        errorTracking: { autocaptureExceptions: false },
        capturePerformance: { network_timing: false },
      }

      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: true,
          disableRemoteConfig: false,
        },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) => {
            if (url.includes('/config')) {
              return Promise.resolve({
                status: 200,
                text: () => Promise.resolve('ok'),
                json: () => Promise.resolve(remoteConfigResponse),
              })
            }
            if (url.includes('/flags/')) {
              return Promise.resolve({
                status: 200,
                text: () => Promise.resolve('ok'),
                json: () => Promise.resolve(flagsResponse),
              })
            }
            return Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve({ status: 'ok' }),
            })
          })
        }
      )

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      // Should fire exactly once — from the flags path, not the remote config path
      // because hasFeatureFlags=true and preloadFeatureFlags=true
      expect(posthog.onRemoteConfigCalls).toHaveLength(1)
      // The callback should receive the flags response (which has the latest values)
      expect(posthog.onRemoteConfigCalls[0]).toMatchObject({
        errorTracking: { autocaptureExceptions: false },
        capturePerformance: { network_timing: false },
      })
    })
  })

  describe('the session recording switch a /flags response carries', () => {
    const createClient = (
      remoteConfigResponse: Record<string, unknown>,
      flagsResponse: Record<string, unknown>
    ): void => {
      ;[posthog, mocks] = createTestClientWithRemoteConfig('TEST_API_KEY', { flushAt: 1 }, (_mocks) => {
        _mocks.fetch.mockImplementation((url) => {
          const body = url.includes('/config') ? remoteConfigResponse : url.includes('/flags/') ? flagsResponse : {}
          return Promise.resolve({
            status: 200,
            text: () => Promise.resolve('ok'),
            json: () => Promise.resolve(body),
          })
        })
      })
    }
    const flags = { flags: {}, featureFlags: {}, featureFlagPayloads: {}, requestId: 'req-flags' }
    const cachedRemoteConfig = (): Omit<PostHogRemoteConfig, 'surveys'> | undefined =>
      posthog.getPersistedProperty(PostHogPersistedProperty.RemoteConfig)

    it('turns the cached /config switch off and keeps the rest of it', async () => {
      createClient(
        {
          hasFeatureFlags: true,
          errorTracking: { autocaptureExceptions: true },
          sessionRecording: { endpoint: '/s/', consoleLogRecordingEnabled: false },
        },
        { ...flags, sessionRecording: false }
      )

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      expect(cachedRemoteConfig()).toMatchObject({
        hasFeatureFlags: true,
        errorTracking: { autocaptureExceptions: true },
        sessionRecording: false,
      })
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplay)).toBeUndefined()
    })

    it('leaves the cached /config switch alone for a /flags replay config', async () => {
      createClient(
        { hasFeatureFlags: true, sessionRecording: false },
        { ...flags, sessionRecording: { endpoint: '/s/', sampleRate: '0.5' } }
      )

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      expect(cachedRemoteConfig()?.sessionRecording).toBe(false)
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplay)).toEqual({
        endpoint: '/s/',
        sampleRate: '0.5',
      })
    })

    it('restores the cached /config replay config when a later /flags turns replay back on', async () => {
      const sessionRecording = { endpoint: '/s/', consoleLogRecordingEnabled: true, sampleRate: '0.5' }
      let flagsResponse: Record<string, unknown> = { ...flags, sessionRecording: false }
      ;[posthog, mocks] = createTestClientWithRemoteConfig('TEST_API_KEY', { flushAt: 1 }, (_mocks) => {
        _mocks.fetch.mockImplementation((url) => {
          const body = url.includes('/config')
            ? { hasFeatureFlags: true, sessionRecording }
            : url.includes('/flags/')
              ? flagsResponse
              : {}
          return Promise.resolve({ status: 200, text: () => Promise.resolve('ok'), json: () => Promise.resolve(body) })
        })
      })

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()
      expect(cachedRemoteConfig()?.sessionRecording).toBe(false)

      flagsResponse = { ...flags, sessionRecording: { endpoint: '/s/', sampleRate: '0.5' } }
      await posthog.reloadFeatureFlagsAsync()
      await waitForPromises()

      expect(cachedRemoteConfig()?.sessionRecording).toEqual(sessionRecording)
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplay)).toEqual({
        endpoint: '/s/',
        sampleRate: '0.5',
      })
    })

    it('leaves the cached /config switch alone when /flags carries none', async () => {
      const sessionRecording = { endpoint: '/s/', consoleLogRecordingEnabled: false }
      createClient({ hasFeatureFlags: true, sessionRecording }, flags)

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      expect(cachedRemoteConfig()?.sessionRecording).toEqual(sessionRecording)
    })
  })

  describe('disableRemoteFeatureFlags', () => {
    const mockRemoteConfigEndpoint = (
      remoteConfigResponse: Record<string, unknown>
    ): Parameters<typeof createTestClient>[2] => {
      return (_mocks) => {
        _mocks.fetch.mockImplementation((url) => {
          if (url.includes('/config')) {
            return Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () => Promise.resolve(remoteConfigResponse),
            })
          }
          return Promise.resolve({
            status: 200,
            text: () => Promise.resolve('ok'),
            json: () => Promise.resolve({ status: 'ok' }),
          })
        })
      }
    }

    it('fires onRemoteConfig from the remote config response and skips the flags request', async () => {
      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: true,
          disableRemoteConfig: false,
          disableRemoteFeatureFlags: true,
        },
        mockRemoteConfigEndpoint({
          hasFeatureFlags: true,
          supportedCompression: ['gzip-js'],
          errorTracking: { autocaptureExceptions: true },
          capturePerformance: { network_timing: true },
          sessionRecording: false,
          surveys: false,
        })
      )

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      // Fires from the remote config path because the flags request is skipped entirely
      expect(posthog.onRemoteConfigCalls).toHaveLength(1)
      expect(posthog.onRemoteConfigCalls[0]).toMatchObject({
        errorTracking: { autocaptureExceptions: true },
      })
      const flagsCalls = mocks.fetch.mock.calls.filter(([url]) => url.includes('/flags/'))
      expect(flagsCalls).toHaveLength(0)
    })

    it('turns the cached /config switch off for a config-fetching /flags response', async () => {
      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        { flushAt: 1, disableRemoteFeatureFlags: true },
        (_mocks) => {
          _mocks.fetch.mockImplementation((url) =>
            Promise.resolve({
              status: 200,
              text: () => Promise.resolve('ok'),
              json: () =>
                Promise.resolve(
                  url.includes('/flags/')
                    ? { featureFlags: {}, flags: {}, requestId: 'req-flags', sessionRecording: false }
                    : {}
                ),
            })
          )
        }
      )
      posthog.setPersistedProperty(PostHogPersistedProperty.RemoteConfig, {
        hasFeatureFlags: true,
        sessionRecording: { endpoint: '/s/' },
      })

      await posthog.flagsConfigAsync()
      await waitForPromises()

      expect(posthog.getPersistedProperty<PostHogRemoteConfig>(PostHogPersistedProperty.RemoteConfig)).toMatchObject({
        hasFeatureFlags: true,
        sessionRecording: false,
      })
    })

    it('does not wipe locally supplied flags when remote config has no feature flags', async () => {
      ;[posthog, mocks] = createTestClientWithRemoteConfig(
        'TEST_API_KEY',
        {
          flushAt: 1,
          preloadFeatureFlags: true,
          disableRemoteConfig: false,
          disableRemoteFeatureFlags: true,
        },
        mockRemoteConfigEndpoint({
          hasFeatureFlags: false,
          supportedCompression: ['gzip-js'],
          errorTracking: false,
          capturePerformance: false,
          sessionRecording: false,
          surveys: false,
        })
      )

      posthog.updateFlags({ 'local-flag': true })

      await posthog.reloadRemoteConfigAsync()
      await waitForPromises()

      expect(posthog.getFeatureFlags()).toEqual({ 'local-flag': true })
    })
  })
})
