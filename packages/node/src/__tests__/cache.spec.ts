import { FlagDefinitionCacheProvider, FlagDefinitionCacheData } from '../extensions/feature-flags/cache'
import { PostHogFeatureFlag, PostHogOptions } from '../types'
import { PostHog } from '../entrypoints/index.node'
import { anyLocalEvalCall, apiImplementation, captureRequests } from './utils'

vi.spyOn(console, 'debug').mockImplementation()
vi.spyOn(console, 'warn').mockImplementation()

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

describe('FlagDefinitionCacheProvider Integration', () => {
  let posthog: PostHog
  let mockCacheProvider: vi.Mocked<FlagDefinitionCacheProvider>
  let onErrorMock: vi.Mock

  const testFlagDataApiResponse = {
    flags: [
      {
        id: 1,
        name: 'Test Flag',
        key: 'test-flag',
        active: true,
        deleted: false,
        rollout_percentage: null,
        ensure_experience_continuity: false,
        experiment_set: [],
      } as PostHogFeatureFlag,
    ],
    group_type_mapping: { '0': 'company' },
    cohorts: {},
  }

  const testFlagData: FlagDefinitionCacheData = {
    flags: [
      {
        id: 1,
        name: 'Test Flag',
        key: 'test-flag',
        active: true,
        deleted: false,
        rollout_percentage: null,
        ensure_experience_continuity: false,
        experiment_set: [],
      } as PostHogFeatureFlag,
    ],
    groupTypeMapping: { '0': 'company' },
    cohorts: {},
    minimalFlagCalledEvents: false,
  }

  const publishedFlagData = {
    ...testFlagData,
    group_type_mapping: testFlagData.groupTypeMapping,
    minimal_flag_called_events: false,
  }

  vi.useFakeTimers()

  beforeEach(() => {
    mockedFetch.mockClear()
    onErrorMock = vi.fn()
    mockCacheProvider = {
      getFlagDefinitions: vi.fn(),
      shouldFetchFlagDefinitions: vi.fn(),
      onFlagDefinitionsReceived: vi.fn(),
      shutdown: vi.fn(),
    }
  })

  afterEach(async () => {
    if (posthog) {
      await posthog.shutdown()
    }
  })

  describe('Provider-only local evaluation', () => {
    const cachedDefinitions: FlagDefinitionCacheData = {
      ...testFlagData,
      flags: [{ ...testFlagData.flags[0], filters: { groups: [{}] } }],
      property_matching_version: 2,
    }

    const createConsumer = (options: PostHogOptions = {}): void => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
        beforeSend: () => null,
        ...options,
      })
      posthog.on('error', onErrorMock)
    }

    it.each(['sync', 'async'])('evaluates locally on the first call with a %s provider', async (mode) => {
      if (mode === 'sync') {
        mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
        mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
      } else {
        mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
        mockCacheProvider.getFlagDefinitions.mockResolvedValue(cachedDefinitions)
      }
      createConsumer()
      const onLoad = vi.fn()
      posthog.on('localEvaluationFlagsLoaded', onLoad)

      const flags = await posthog.evaluateFlags('user')

      expect(flags.getFlag('test-flag')).toBe(true)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
      expect(onLoad).toHaveBeenCalledWith(1)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it.each(['true', 'throw', 'hang'])(
      'reads the cache without invoking a decision that would %s',
      async (decision) => {
        mockCacheProvider.shouldFetchFlagDefinitions.mockImplementation(() => {
          if (decision === 'throw') {
            throw new Error('Coordination failed')
          }
          return decision === 'hang' ? new Promise<boolean>(() => {}) : true
        })
        mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
        createConsumer({ featureFlagsPollingInterval: 5000 })

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)
        await vi.advanceTimersByTimeAsync(5000)
        await posthog.reloadFeatureFlags()

        expect((await posthog.evaluateFlags('user')).getFlag('test-flag')).toBe(true)
        expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(3)
        expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
        expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
        expect(mockedFetch).not.toHaveBeenCalled()
        expect(onErrorMock).not.toHaveBeenCalled()
      }
    )

    it.each([{ secretKey: '  ' }, { personalApiKey: '  ' }, { secretKey: '', personalApiKey: 'TEST_KEY' }])(
      'reads only the cache when the selected credential normalizes to absent: %j',
      async (options) => {
        mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(true)
        mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
        createConsumer(options)

        expect(await posthog.waitForLocalEvaluationReady()).toBe(true)
        expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
        expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
        expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
        expect(mockedFetch).not.toHaveBeenCalled()
      }
    )

    it('cannot claim shared fetch leadership or block a credentialed publisher from refreshing', async () => {
      let leaseHeld = false
      let sharedDefinitions = cachedDefinitions
      mockCacheProvider.shouldFetchFlagDefinitions.mockImplementation(() => {
        if (leaseHeld) {
          return false
        }
        leaseHeld = true
        return true
      })
      mockCacheProvider.getFlagDefinitions.mockImplementation(() => sharedDefinitions)
      mockCacheProvider.onFlagDefinitionsReceived.mockImplementation((data) => {
        sharedDefinitions = data
        leaseHeld = false
      })
      createConsumer()
      await posthog.reloadFeatureFlags()
      expect(leaseHeld).toBe(false)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()

      mockedFetch.mockImplementation(apiImplementation({ localFlags: cachedDefinitions }))
      const publisher = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        secretKey: 'TEST_SECRET_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: 5000,
        fetchRetryCount: 0,
        beforeSend: () => null,
      })
      try {
        expect(await publisher.waitForLocalEvaluationReady()).toBe(true)
        expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledTimes(1)
        await posthog.reloadFeatureFlags()
        expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
        expect(leaseHeld).toBe(false)

        mockedFetch.mockImplementation(
          apiImplementation({
            localFlags: { ...cachedDefinitions, flags: [{ ...cachedDefinitions.flags[0], active: false }] },
          })
        )
        await vi.advanceTimersByTimeAsync(5000)
        expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(2)
        expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledTimes(2)
        expect(mockedFetch).toHaveBeenCalledTimes(2)

        await posthog.reloadFeatureFlags()
        expect((await posthog.evaluateFlags('user')).getFlag('test-flag')).toBe(false)
        expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(2)
        expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledTimes(2)
        expect(mockedFetch).toHaveBeenCalledTimes(2)
      } finally {
        await publisher.shutdown()
      }
    })

    it('refreshes from the provider on manual reload without automatic polling', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
      createConsumer()
      expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)

      mockCacheProvider.getFlagDefinitions.mockReturnValue({
        ...cachedDefinitions,
        flags: [{ ...cachedDefinitions.flags[0], active: false }],
      })
      await posthog.reloadFeatureFlags()

      const flags = await posthog.evaluateFlags('user')
      expect(flags.getFlag('test-flag')).toBe(false)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('polls the provider and stops refreshing on shutdown', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
      createConsumer({ featureFlagsPollingInterval: 5000 })
      expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

      mockCacheProvider.getFlagDefinitions.mockReturnValue({
        ...cachedDefinitions,
        flags: [{ ...cachedDefinitions.flags[0], active: false }],
      })
      await vi.advanceTimersByTimeAsync(5000)

      const flags = await posthog.evaluateFlags('user')
      expect(flags.getFlag('test-flag')).toBe(false)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()

      await posthog.shutdown()
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(5000)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
    })

    describe.each([false, true])('fetch boundary with prior definitions: %s', (alreadyLoaded) => {
      it.each(['empty cache', 'read failure', 'malformed cache'])(
        'does not make a direct request for %s',
        async (scenario) => {
          mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
          mockCacheProvider.getFlagDefinitions.mockReturnValue(alreadyLoaded ? cachedDefinitions : undefined)
          createConsumer()
          await posthog.reloadFeatureFlags()
          mockCacheProvider.shouldFetchFlagDefinitions.mockClear()
          mockCacheProvider.getFlagDefinitions.mockClear()
          onErrorMock.mockClear()

          mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
          if (scenario === 'read failure') {
            mockCacheProvider.getFlagDefinitions.mockRejectedValue(new Error('Cache read failed'))
          } else if (scenario === 'malformed cache') {
            mockCacheProvider.getFlagDefinitions.mockReturnValue({ ...cachedDefinitions, flags: null } as any)
          }

          await expect(posthog.reloadFeatureFlags()).resolves.toBeUndefined()

          expect(posthog.isLocalEvaluationReady()).toBe(alreadyLoaded)
          expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
          expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
          if (scenario === 'read failure') {
            expect(onErrorMock).toHaveBeenCalledWith(
              expect.objectContaining({ message: expect.stringContaining('failed') })
            )
          }
          expect(
            await posthog.getFeatureFlag('test-flag', 'user', {
              onlyEvaluateLocally: true,
              sendFeatureFlagEvents: false,
            })
          ).toBe(alreadyLoaded ? true : undefined)
          expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
          expect(mockedFetch).not.toHaveBeenCalled()
        }
      )
    })

    it('retries an empty provider on first evaluation and uses definitions once available', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      createConsumer()
      await posthog.reloadFeatureFlags()
      expect(posthog.isLocalEvaluationReady()).toBe(false)

      mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
      const flags = await posthog.evaluateFlags('user')

      expect(flags.getFlag('test-flag')).toBe(true)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it.each([{ enableLocalEvaluation: false }, { disabled: true }])('respects opt-outs: %j', async (options) => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
      createConsumer(options)

      await posthog.reloadFeatureFlags()
      expect(await posthog.waitForLocalEvaluationReady()).toBe(false)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.getFlagDefinitions).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('requires a project token even with a provider', async () => {
      posthog = new PostHog('', { flagDefinitionCacheProvider: mockCacheProvider })

      await posthog.reloadFeatureFlags()
      expect(await posthog.waitForLocalEvaluationReady()).toBe(false)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('does not start definition loading without a credential or provider', async () => {
      posthog = new PostHog('TEST_API_KEY')

      await posthog.reloadFeatureFlags()
      expect(await posthog.waitForLocalEvaluationReady()).toBe(false)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockedFetch).not.toHaveBeenCalled()
    })
  })

  describe('Cache Initialization', () => {
    it.each([true, false])(
      'loads initial definitions without polling when the interval is null (cache hit: %s)',
      async (cacheHit) => {
        const flags = [{ ...testFlagData.flags[0], filters: { groups: [{}] } }]
        mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
        mockCacheProvider.getFlagDefinitions.mockReturnValue(cacheHit ? { ...testFlagData, flags } : undefined)
        mockedFetch.mockImplementation(apiImplementation({ localFlags: { ...testFlagDataApiResponse, flags } }))

        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          flagDefinitionCacheProvider: mockCacheProvider,
          featureFlagsPollingInterval: null,
          fetchRetryCount: 0,
        })

        expect(
          await posthog.getFeatureFlag('test-flag', 'user', {
            onlyEvaluateLocally: true,
            sendFeatureFlagEvents: false,
          })
        ).toBe(true)
        expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
        expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
        if (cacheHit) {
          expect(mockedFetch).not.toHaveBeenCalled()
        } else {
          expect(mockedFetch).toHaveBeenCalledTimes(1)
          expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
        }
        expect(vi.getTimerCount()).toBe(0)

        await vi.advanceTimersByTimeAsync(60_000)

        expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
        expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
        expect(mockedFetch).toHaveBeenCalledTimes(cacheHit ? 0 : 1)
        expect(vi.getTimerCount()).toBe(0)
      }
    )

    it('calls getFlagDefinitions when shouldFetchFlagDefinitions returns false', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      // Wait for initial load
      await vi.runOnlyPendingTimersAsync()

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('uses cached data to initialize flags when available', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      // Wait for initial load from cache
      await vi.runOnlyPendingTimersAsync()

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalled()
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('fetches directly when shouldFetchFlagDefinitions returns true', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      // When shouldFetchFlagDefinitions returns true, we fetch directly without checking cache
      expect(mockCacheProvider.getFlagDefinitions).not.toHaveBeenCalled()
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('emits localEvaluationFlagsLoaded event with correct flag count after loading from cache', async () => {
      const onLoadMock = vi.fn()
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      posthog.on('localEvaluationFlagsLoaded', onLoadMock)

      await vi.runOnlyPendingTimersAsync()

      expect(onLoadMock).toHaveBeenCalledWith(1)
    })

    it('concurrent loadFeatureFlags calls share the same promise', async () => {
      mockCacheProvider.getFlagDefinitions.mockResolvedValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      const poller = (posthog as any).featureFlagsPoller
      const promises = Array.from({ length: 5 }, () => poller.loadFeatureFlags())

      await Promise.all(promises)

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
    })
  })

  describe('Fetch Coordination', () => {
    it('calls shouldFetchFlagDefinitions before each poll', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: 5000,
        fetchRetryCount: 0,
      })

      await posthog.waitForLocalEvaluationReady()
      mockCacheProvider.shouldFetchFlagDefinitions.mockClear()
      mockedFetch.mockClear()
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      await vi.advanceTimersByTimeAsync(5000)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockedFetch).not.toHaveBeenCalled()

      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
      await vi.advanceTimersByTimeAsync(5000)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('fetches and calls onFlagDefinitionsReceived when shouldFetch returns true', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledWith(publishedFlagData)
    })

    it('skips fetch and reloads from cache when shouldFetch returns false', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValueOnce(undefined).mockReturnValue({
        ...testFlagData,
        flags: testFlagData.flags.map((flag) => ({
          ...flag,
          filters: { groups: [{ rollout_percentage: 100 }] },
        })),
      })
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
        featureFlagsPollingInterval: 5000,
      })

      await posthog.waitForLocalEvaluationReady()
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(
        await posthog.getFeatureFlag('test-flag', 'user-123', {
          onlyEvaluateLocally: true,
          sendFeatureFlagEvents: false,
        })
      ).toBe(false)
      mockCacheProvider.shouldFetchFlagDefinitions.mockClear()
      mockCacheProvider.getFlagDefinitions.mockClear()
      mockedFetch.mockClear()

      await vi.advanceTimersByTimeAsync(5000)

      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(
        await posthog.getFeatureFlag('test-flag', 'user-123', {
          onlyEvaluateLocally: true,
          sendFeatureFlagEvents: false,
        })
      ).toBe(true)
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('emergency fallback: fetches when shouldFetch is false, cache is empty, AND no flags loaded', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      // Should fetch despite shouldFetch returning false because we have no flags at all
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it("doesn't call onFlagDefinitionsReceived when fetch is skipped", async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
    })
  })

  describe('Error Handling', () => {
    it('catches getFlagDefinitions errors, logs them, continues initialization', async () => {
      const error = new Error('Cache read failed')
      mockCacheProvider.getFlagDefinitions.mockImplementation(() => {
        throw error
      })
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      posthog.on('error', onErrorMock)

      await posthog.waitForLocalEvaluationReady()

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(onErrorMock).toHaveBeenCalledWith(new Error('Failed to load from cache: Error: Cache read failed'))
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('catches shouldFetchFlagDefinitions errors, defaults to fetching', async () => {
      const error = new Error('Distributed lock failed')
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockRejectedValue(error)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      posthog.on('error', onErrorMock)

      await vi.runOnlyPendingTimersAsync()

      expect(onErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Error in shouldFetchFlagDefinitions'),
        })
      )
      // Should still fetch as a safe default
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('catches onFlagDefinitionsReceived errors, keeps flags in memory', async () => {
      const error = new Error('Cache write failed')
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
      mockCacheProvider.onFlagDefinitionsReceived.mockRejectedValue(error)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      posthog.on('error', onErrorMock)

      await vi.runOnlyPendingTimersAsync()

      expect(onErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Failed to store in cache'),
        })
      )
      // Flags should still be available in memory
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('catches shutdown errors, logs and continues', async () => {
      const error = new Error('Failed to release lock')
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.shutdown.mockRejectedValue(error)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      posthog.on('error', onErrorMock)

      await vi.runOnlyPendingTimersAsync()
      await posthog.shutdown()

      expect(onErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Error during cache shutdown'),
        })
      )
      expect(mockCacheProvider.shutdown).toHaveBeenCalled()
    })
  })

  describe('Provider call timeouts', () => {
    const PROVIDER_CALL_TIMEOUT_MS = 10_000
    // Released after each test, so shutdown does not wait out its budget for an abandoned call.
    let releaseHungCalls: (() => void)[] = []
    const hang = <T>(): Promise<T> => new Promise<T>((resolve) => releaseHungCalls.push(() => resolve(undefined as T)))

    afterEach(async () => {
      releaseHungCalls.forEach((release) => release())
      releaseHungCalls = []
      await vi.advanceTimersByTimeAsync(0)
    })

    const createClient = (options: PostHogOptions = {}): void => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
        ...options,
      })
      posthog.on('error', onErrorMock)
    }

    it('fetches from the API when shouldFetchFlagDefinitions never settles', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockImplementation(() => hang())
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()

      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await expect(reload).resolves.toBeUndefined()

      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(
          `Error in shouldFetchFlagDefinitions: Error: shouldFetchFlagDefinitions timed out after ${PROVIDER_CALL_TIMEOUT_MS}ms`
        )
      )
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      // The abandoned decision call is still pending, so the store is skipped rather than overlapping it.
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(
          'Failed to store in cache: Error: onFlagDefinitionsReceived skipped: an earlier cache provider call has not settled'
        )
      )
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('keeps loaded definitions when getFlagDefinitions never settles', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue({
        ...testFlagData,
        flags: [{ ...testFlagData.flags[0], filters: { groups: [{}] } }],
      })
      createClient()
      await posthog.reloadFeatureFlags()
      expect(posthog.isLocalEvaluationReady()).toBe(true)

      mockCacheProvider.getFlagDefinitions.mockImplementation(() => hang())
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await expect(reload).resolves.toBeUndefined()

      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(`Failed to load from cache: Error: getFlagDefinitions timed out after ${PROVIDER_CALL_TIMEOUT_MS}ms`)
      )
      expect(posthog.isLocalEvaluationReady()).toBe(true)
      expect(
        await posthog.getFeatureFlag('test-flag', 'user', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })
      ).toBe(true)
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('keeps fetched definitions in memory when onFlagDefinitionsReceived never settles', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
      mockCacheProvider.onFlagDefinitionsReceived.mockImplementation(() => hang())
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()

      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await expect(reload).resolves.toBeUndefined()

      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(
          `Failed to store in cache: Error: onFlagDefinitionsReceived timed out after ${PROVIDER_CALL_TIMEOUT_MS}ms`
        )
      )
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('keeps polling after a provider call never settles', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      // The shortest polling interval the SDK allows.
      const POLLING_INTERVAL_MS = 5000
      createClient({ featureFlagsPollingInterval: POLLING_INTERVAL_MS })
      expect(await posthog.waitForLocalEvaluationReady()).toBe(true)

      mockCacheProvider.shouldFetchFlagDefinitions.mockImplementationOnce(() => hang())
      mockCacheProvider.shouldFetchFlagDefinitions.mockClear()
      mockCacheProvider.getFlagDefinitions.mockClear()
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      await vi.advanceTimersByTimeAsync(POLLING_INTERVAL_MS)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      expect(mockedFetch).toHaveBeenCalledTimes(1)

      releaseHungCalls.forEach((release) => release())
      await vi.advanceTimersByTimeAsync(POLLING_INTERVAL_MS)
      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
    })

    it('does not hang the first evaluation when getFlagDefinitions never settles', async () => {
      mockCacheProvider.getFlagDefinitions.mockImplementation(() => hang())
      createClient({ personalApiKey: undefined })

      let flagValue: unknown = 'pending'
      const evaluation = posthog
        .getFeatureFlag('test-flag', 'user', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })
        .then((value) => (flagValue = value))
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await evaluation

      expect(flagValue).toBeUndefined()
      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(`Failed to load from cache: Error: getFlagDefinitions timed out after ${PROVIDER_CALL_TIMEOUT_MS}ms`)
      )
      expect(mockedFetch).not.toHaveBeenCalled()
    })
  })

  describe('Provider failure visibility', () => {
    it.each([
      [
        'shouldFetchFlagDefinitions',
        () => mockCacheProvider.shouldFetchFlagDefinitions.mockRejectedValue(new Error('redis down')),
        'Error in shouldFetchFlagDefinitions',
      ],
      [
        'getFlagDefinitions',
        () => {
          mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
          mockCacheProvider.getFlagDefinitions.mockRejectedValue(new Error('redis down'))
        },
        'Failed to load from cache',
      ],
      [
        'onFlagDefinitionsReceived',
        () => {
          mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
          mockCacheProvider.onFlagDefinitionsReceived.mockRejectedValue(new Error('redis down'))
        },
        'Failed to store in cache',
      ],
    ])('logs a failing %s without an error listener', async (_method, setUp, message) => {
      const warn = vi.mocked(console.warn)
      warn.mockClear()
      setUp()
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
      })

      posthog.on('error', onErrorMock)

      await posthog.reloadFeatureFlags()

      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${message} (details in the error event)`))
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('redis down'))
      expect(onErrorMock).toHaveBeenCalledWith(expect.objectContaining({ message: `${message}: Error: redis down` }))
    })

    it('logs the full message of an error the SDK raised itself', async () => {
      const warn = vi.mocked(console.warn)
      warn.mockClear()
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue('not-an-object' as unknown as FlagDefinitionCacheData)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
      })

      await posthog.reloadFeatureFlags()

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to load from cache: Error: malformed flag definitions')
      )
    })

    it('survives a provider shutdown that rejects with a value that cannot become a string', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shutdown.mockRejectedValue(Object.create(null))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
      })
      posthog.on('error', onErrorMock)
      await posthog.reloadFeatureFlags()

      await expect(posthog.shutdown()).resolves.toBeUndefined()
      expect(onErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Error during cache shutdown: [object Object]' })
      )
    })

    it('logs a failing shutdown without an error listener', async () => {
      const warn = vi.mocked(console.warn)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shutdown.mockRejectedValue(new Error('redis down'))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
      })
      await posthog.reloadFeatureFlags()
      warn.mockClear()

      await posthog.shutdown()

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Error during cache shutdown (details in the error event)')
      )
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('redis down'))
    })
  })

  describe('Abandoned provider calls', () => {
    const PROVIDER_CALL_TIMEOUT_MS = 10_000
    const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((r) => (resolve = r))
      return { promise, resolve }
    }

    const createClient = (options: PostHogOptions = {}): void => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
        ...options,
      })
      posthog.on('error', onErrorMock)
    }

    it('fails later provider calls until a timed-out call settles', async () => {
      const stuckStore = deferred<void>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
      mockCacheProvider.onFlagDefinitionsReceived.mockReturnValueOnce(stuckStore.promise)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()

      const firstReload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await firstReload
      onErrorMock.mockClear()

      await posthog.reloadFeatureFlags()

      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledTimes(1)
      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(
          'Error in shouldFetchFlagDefinitions: Error: shouldFetchFlagDefinitions skipped: an earlier cache provider call has not settled'
        )
      )
      expect(mockedFetch).toHaveBeenCalledTimes(2)

      stuckStore.resolve()
      await vi.advanceTimersByTimeAsync(0)
      await posthog.reloadFeatureFlags()

      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(2)
      expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledTimes(2)
    })

    it('flushes queued events while a flag load is still in progress at shutdown', async () => {
      const decision = deferred<boolean>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(decision.promise)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient({ flushAt: 100, disableCompression: true })
      const reload = posthog.reloadFeatureFlags()
      posthog.capture({ distinctId: 'user-1', event: 'queued event' })
      await vi.advanceTimersByTimeAsync(0)
      expect(captureRequests(mockedFetch)).toHaveLength(0)

      const shutdown = posthog.shutdown(1000)
      await vi.advanceTimersByTimeAsync(100)

      expect(captureRequests(mockedFetch)).toHaveLength(1)

      decision.resolve(false)
      await vi.advanceTimersByTimeAsync(1000)
      await shutdown
      await reload
    })

    it('waits for a load in progress before shutting the provider down', async () => {
      const decision = deferred<boolean>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(decision.promise)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      createClient()
      const reload = posthog.reloadFeatureFlags()

      const shutdown = posthog.shutdown()
      await vi.advanceTimersByTimeAsync(100)
      expect(mockCacheProvider.shutdown).not.toHaveBeenCalled()

      decision.resolve(false)
      await shutdown
      await reload

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.getFlagDefinitions.mock.invocationCallOrder[0]).toBeLessThan(
        mockCacheProvider.shutdown.mock.invocationCallOrder[0]
      )
    })

    it('shuts the provider down once a call that was pending at shutdown settles, and calls it no more', async () => {
      const warn = vi.mocked(console.warn)
      const stuckDecision = deferred<boolean>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(stuckDecision.promise)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await reload
      warn.mockClear()

      let shutdownDone = false
      const shutdown = posthog.shutdown(1000).then(() => (shutdownDone = true))
      await vi.advanceTimersByTimeAsync(0)

      // The abandoned call isn't waited for, so the shutdown budget is left for events.
      expect(shutdownDone).toBe(true)
      await shutdown
      expect(mockCacheProvider.shutdown).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Deferred cache provider shutdown'))

      // Once the stuck call settles, the provider's cleanup runs, exactly once.
      stuckDecision.resolve(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)

      mockCacheProvider.shouldFetchFlagDefinitions.mockClear()
      onErrorMock.mockClear()
      warn.mockClear()
      await posthog.reloadFeatureFlags()
      await posthog.shutdown()
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(onErrorMock).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    })

    it('does not read the cache when a fetch decision pending at a deferred shutdown says not to fetch', async () => {
      const warn = vi.mocked(console.warn)
      const decision = deferred<boolean>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(decision.promise)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)

      const shutdown = posthog.shutdown(500)
      await vi.advanceTimersByTimeAsync(1000)
      await shutdown
      expect(mockCacheProvider.shutdown).not.toHaveBeenCalled()
      warn.mockClear()
      onErrorMock.mockClear()

      decision.resolve(false)
      await reload
      await vi.advanceTimersByTimeAsync(0)

      expect(mockCacheProvider.getFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(onErrorMock).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    })

    it.each(['rejects', 'times out'])(
      'does not report a fetch decision pending at a deferred shutdown that %s',
      async (outcome) => {
        const warn = vi.mocked(console.warn)
        let rejectDecision!: (err: Error) => void
        mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(
          new Promise<boolean>((_, reject) => (rejectDecision = reject))
        )
        createClient()
        const reload = posthog.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(0)

        const shutdown = posthog.shutdown(500)
        await vi.advanceTimersByTimeAsync(1000)
        await shutdown
        warn.mockClear()
        onErrorMock.mockClear()

        if (outcome === 'rejects') {
          rejectDecision(new Error('redis down'))
        } else {
          await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
        }
        await reload
        await vi.advanceTimersByTimeAsync(0)

        expect(onErrorMock).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
      }
    )

    it('does not report a cache read pending at a deferred shutdown that rejects', async () => {
      const warn = vi.mocked(console.warn)
      let rejectRead!: (err: Error) => void
      mockCacheProvider.getFlagDefinitions.mockReturnValueOnce(
        new Promise<FlagDefinitionCacheData | undefined>((_, reject) => (rejectRead = reject))
      )
      createClient({ personalApiKey: undefined })
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)

      const shutdown = posthog.shutdown(500)
      await vi.advanceTimersByTimeAsync(1000)
      await shutdown
      warn.mockClear()
      onErrorMock.mockClear()

      rejectRead(new Error('redis down'))
      await reload
      await vi.advanceTimersByTimeAsync(0)

      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(onErrorMock).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    })

    it('does not report a cache store pending at a deferred shutdown that rejects', async () => {
      const warn = vi.mocked(console.warn)
      let rejectStore!: (err: Error) => void
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(true)
      mockCacheProvider.onFlagDefinitionsReceived.mockReturnValueOnce(
        new Promise<void>((_, reject) => (rejectStore = reject))
      )
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)
      expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledTimes(1)

      const shutdown = posthog.shutdown(500)
      await vi.advanceTimersByTimeAsync(1000)
      await shutdown
      warn.mockClear()
      onErrorMock.mockClear()

      rejectStore(new Error('redis down'))
      await reload
      await vi.advanceTimersByTimeAsync(0)

      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(onErrorMock).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    })

    it('does not report errors for flag reads after shutdown without a credential', async () => {
      const warn = vi.mocked(console.warn)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      createClient({ personalApiKey: undefined })
      await posthog.reloadFeatureFlags()
      await posthog.shutdown()
      warn.mockClear()
      onErrorMock.mockClear()
      mockCacheProvider.getFlagDefinitions.mockClear()

      const read = { onlyEvaluateLocally: true, sendFeatureFlagEvents: false }
      expect(await posthog.getFeatureFlag('test-flag', 'user', read)).toBeUndefined()
      expect(await posthog.getFeatureFlag('test-flag', 'user', read)).toBeUndefined()

      expect(mockCacheProvider.getFlagDefinitions).not.toHaveBeenCalled()
      expect(onErrorMock).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    })

    it('stops waiting for a definitions body that stalls after a 200 at shutdown', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(true)
      mockedFetch.mockImplementation(async (url) => {
        if (String(url).includes('/flags/definitions')) {
          return {
            status: 200,
            headers: new Headers(),
            text: () => new Promise<string>(() => {}),
            json: () => new Promise<unknown>(() => {}),
          } as unknown as Response
        }
        return apiImplementation({ localFlags: testFlagDataApiResponse })(url)
      })
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)

      const shutdown = posthog.shutdown(1000)
      await vi.advanceTimersByTimeAsync(0)
      await shutdown
      await reload

      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
      expect(posthog.isLocalEvaluationReady()).toBe(false)
      expect(onErrorMock).not.toHaveBeenCalled()
    })

    it('reports a deferred provider shutdown that fails or never settles', async () => {
      const stuckDecision = deferred<boolean>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(stuckDecision.promise)
      mockCacheProvider.shutdown.mockImplementation(() => new Promise<void>(() => {}))
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await reload
      await posthog.shutdown(1000)
      onErrorMock.mockClear()

      stuckDecision.resolve(false)
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)

      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(onErrorMock).toHaveBeenCalledWith(
        new Error(`Error during cache shutdown: Error: shutdown timed out after ${PROVIDER_CALL_TIMEOUT_MS}ms`)
      )
    })

    it('does not call the provider after its shutdown when a load outlives the shutdown budget', async () => {
      const response = deferred<void>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(true)
      mockedFetch.mockImplementation(async (...args) => {
        await response.promise
        return apiImplementation({ localFlags: testFlagDataApiResponse })(...args)
      })
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)

      const shutdown = posthog.shutdown(1000)
      await vi.advanceTimersByTimeAsync(1000)
      await shutdown
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)

      response.resolve()
      await reload
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
    })

    it('gives the provider shutdown its budget when a definitions request outlives the shutdown timeout', async () => {
      const response = deferred<void>()
      let providerShutDown = false
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(true)
      mockCacheProvider.shutdown.mockImplementation(
        () =>
          new Promise<void>((resolve) =>
            setTimeout(() => {
              providerShutDown = true
              resolve()
            }, 10)
          )
      )
      mockedFetch.mockImplementation(async (...args) => {
        await response.promise
        return apiImplementation({ localFlags: testFlagDataApiResponse })(...args)
      })
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)

      const shutdown = posthog.shutdown(1000)
      await vi.advanceTimersByTimeAsync(1001)
      await shutdown

      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
      expect(providerShutDown).toBe(true)
      expect(onErrorMock).not.toHaveBeenCalled()

      response.resolve()
      await vi.advanceTimersByTimeAsync(20)
      await reload
      expect(mockCacheProvider.onFlagDefinitionsReceived).not.toHaveBeenCalled()
      expect(onErrorMock).not.toHaveBeenCalled()
    })

    it('does not request definitions once shutdown has started', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(new Promise<boolean>(() => {}))
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)

      const shutdown = posthog.shutdown()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await shutdown
      await reload

      expect(mockedFetch.mock.calls.filter(([url]) => String(url).includes('/flags/definitions'))).toHaveLength(0)
    })

    it('reports a deferred provider shutdown once across repeated client shutdowns', async () => {
      const warn = vi.mocked(console.warn)
      const stuckDecision = deferred<boolean>()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValueOnce(stuckDecision.promise)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()
      const reload = posthog.reloadFeatureFlags()
      await vi.advanceTimersByTimeAsync(PROVIDER_CALL_TIMEOUT_MS)
      await reload
      warn.mockClear()
      onErrorMock.mockClear()

      await posthog.shutdown(1000)
      await posthog.shutdown(1000)

      expect(warn.mock.calls.filter(([msg]) => String(msg).includes('Deferred cache provider shutdown'))).toHaveLength(
        1
      )
      expect(onErrorMock).toHaveBeenCalledTimes(1)

      stuckDecision.resolve(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(mockCacheProvider.shutdown).toHaveBeenCalledTimes(1)
    })

    it('awaits a thenable returned by shutdown within the shutdown budget', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      let finishShutdown!: () => void
      const thenable = {
        then: (onFulfilled: () => void) => {
          finishShutdown = onFulfilled
        },
      }
      mockCacheProvider.shutdown.mockReturnValue(thenable as unknown as Promise<void>)
      createClient()
      await posthog.reloadFeatureFlags()

      let shutDown = false
      const shutdown = posthog.shutdown(1000).then(() => (shutDown = true))
      await vi.advanceTimersByTimeAsync(100)
      expect(shutDown).toBe(false)

      finishShutdown()
      await shutdown
      expect(onErrorMock).not.toHaveBeenCalled()
    })
  })

  describe('Malformed cache data', () => {
    const cachedDefinitions: FlagDefinitionCacheData = {
      ...testFlagData,
      flags: [{ ...testFlagData.flags[0], filters: { groups: [{}] } }],
    }

    const createClient = (options: PostHogOptions = {}): void => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        featureFlagsPollingInterval: null,
        fetchRetryCount: 0,
        ...options,
      })
      posthog.on('error', onErrorMock)
    }

    const malformedCases: [string, unknown][] = [
      ['cache data that is not an object', 'not-an-object'],
      ['an empty string', ''],
      ['false', false],
      ['zero', 0],
      ['flags that are not an array', { ...cachedDefinitions, flags: { 'test-flag': {} } }],
      ['a flag that is not an object', { ...cachedDefinitions, flags: ['test-flag'] }],
      ['a flag without a string key', { ...cachedDefinitions, flags: [{ ...cachedDefinitions.flags[0], key: 1 }] }],
      ['a flag with an empty key', { ...cachedDefinitions, flags: [{ ...cachedDefinitions.flags[0], key: '' }] }],
      ['a flag with a blank key', { ...cachedDefinitions, flags: [{ ...cachedDefinitions.flags[0], key: ' \t' }] }],
      ['a config version 2 flag without a key', { ...cachedDefinitions, flags_v2: [{ id: 2 }] }],
      ['cohorts that are not an object', { ...cachedDefinitions, cohorts: [] }],
      ['a group type mapping that is not an object', { ...cachedDefinitions, group_type_mapping: 'company' }],
      ['a legacy group type mapping that is not an object', { ...cachedDefinitions, groupTypeMapping: ['company'] }],
    ]

    it.each([
      ['null', null],
      ['an object', {}],
      ['a string', 'x'],
    ])('treats config version 2 flags that are %s as omitted', async (_name, flagsV2) => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue({
        ...cachedDefinitions,
        flags_v2: flagsV2,
      } as unknown as FlagDefinitionCacheData)
      createClient()

      await posthog.reloadFeatureFlags()

      expect(posthog.isLocalEvaluationReady()).toBe(true)
      expect(onErrorMock).not.toHaveBeenCalled()
    })

    it.each(malformedCases)('reports %s and keeps the loaded definitions', async (_name, malformed) => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(cachedDefinitions)
      createClient()
      await posthog.reloadFeatureFlags()
      expect(posthog.isLocalEvaluationReady()).toBe(true)
      const onLoad = vi.fn()
      posthog.on('localEvaluationFlagsLoaded', onLoad)

      mockCacheProvider.getFlagDefinitions.mockReturnValue(malformed as FlagDefinitionCacheData)
      await expect(posthog.reloadFeatureFlags()).resolves.toBeUndefined()

      expect(onErrorMock).toHaveBeenCalledTimes(1)
      expect(onErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('Failed to load from cache: Error: malformed') })
      )
      expect(onLoad).not.toHaveBeenCalled()
      expect(
        await posthog.getFeatureFlag('test-flag', 'user', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })
      ).toBe(true)
      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('treats null cache data as an empty cache', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue(null as unknown as undefined)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()

      await posthog.reloadFeatureFlags()

      expect(onErrorMock).not.toHaveBeenCalled()
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('fetches from the API when malformed cache data is all there is', async () => {
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue({ ...cachedDefinitions, cohorts: 'none' } as any)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      createClient()

      await posthog.reloadFeatureFlags()

      expect(onErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('Failed to load from cache: Error: malformed') })
      )
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('reads missing cohorts and group type mapping as empty', async () => {
      const warn = vi.mocked(console.warn)
      warn.mockClear()
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(false)
      mockCacheProvider.getFlagDefinitions.mockReturnValue({
        flags: [
          cachedDefinitions.flags[0],
          {
            ...cachedDefinitions.flags[0],
            key: 'cohort-flag',
            filters: { groups: [{ properties: [{ key: 'id', value: 7, type: 'cohort' }] }] },
          },
        ],
      } as any)
      createClient()

      await posthog.reloadFeatureFlags()

      expect(onErrorMock).not.toHaveBeenCalled()
      expect(posthog.isLocalEvaluationReady()).toBe(true)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('(reason: unsupported_definition): cohort-flag'))
      expect(
        await posthog.getFeatureFlag('test-flag', 'user', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })
      ).toBe(true)
      expect(
        await posthog.getFeatureFlag('cohort-flag', 'user', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })
      ).toBeUndefined()
      expect(mockedFetch).not.toHaveBeenCalled()
    })
  })

  describe('Async/Sync Compatibility', () => {
    it('works with sync getFlagDefinitions', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('works with async getFlagDefinitions', async () => {
      mockCacheProvider.getFlagDefinitions.mockResolvedValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('works with sync shouldFetchFlagDefinitions', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockReturnValue(true)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalled()
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('works with async shouldFetchFlagDefinitions', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(mockCacheProvider.shouldFetchFlagDefinitions).toHaveBeenCalled()
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('clears the cache shutdown timeout when async shutdown resolves first', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.shutdown.mockResolvedValue(undefined)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()
      await posthog.shutdown()

      expect(mockCacheProvider.shutdown).toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('works with sync shutdown', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)
      mockCacheProvider.shutdown.mockReturnValue(undefined)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()
      await posthog.shutdown()

      expect(mockCacheProvider.shutdown).toHaveBeenCalled()
    })
  })

  describe('Data Flow and Edge Cases', () => {
    it('flags loaded from cache are immediately available for evaluation', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      const flagValue = await posthog.getFeatureFlag('test-flag', 'user-123')
      expect(flagValue).toBeDefined()
    })

    it('flags fetched from API are stored via onFlagDefinitionsReceived', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(mockCacheProvider.onFlagDefinitionsReceived).toHaveBeenCalledWith(publishedFlagData)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('cache provider integrates successfully with flag loading', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      // Verify cache provider was used to load flags
      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalled()

      // Verify flags were loaded from cache
      expect(posthog.isLocalEvaluationReady()).toBe(true)
      const flagValue = await posthog.getFeatureFlag('test-flag', 'user-123')
      expect(flagValue).toBeDefined()
    })

    it('works without cache provider (null/undefined)', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      expect(posthog.isLocalEvaluationReady()).toBe(true)
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
    })

    it('handles cache provider returning stale data gracefully', async () => {
      const staleData: FlagDefinitionCacheData = {
        flags: [
          {
            id: 999,
            name: 'Old Flag',
            key: 'old-flag',
            active: false,
            deleted: true,
            rollout_percentage: null,
            ensure_experience_continuity: false,
            experiment_set: [],
          } as PostHogFeatureFlag,
        ],
        groupTypeMapping: {},
        cohorts: {},
      }

      mockCacheProvider.getFlagDefinitions.mockReturnValue(staleData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await vi.runOnlyPendingTimersAsync()

      // Should still initialize with stale data
      expect(posthog.isLocalEvaluationReady()).toBe(true)

      // But flag should evaluate to false since it's inactive
      const flagValue = await posthog.getFeatureFlag('old-flag', 'user-123')
      expect(flagValue).toBe(false)
    })
  })

  describe('initialization behavior', () => {
    it('avoids double cache check when cache misses on initial load', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await posthog.waitForLocalEvaluationReady()

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      expect(mockedFetch).toHaveBeenCalledWith(...anyLocalEvalCall)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(posthog.isLocalEvaluationReady()).toBe(true)
    })

    it('handles multiple flag evaluation calls efficiently with single cache check', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      const results = await Promise.all([
        posthog.getFeatureFlag('test-flag', 'user-1'),
        posthog.getFeatureFlag('test-flag', 'user-2'),
        posthog.getFeatureFlag('test-flag', 'user-3'),
        posthog.getAllFlags('user-4'),
        posthog.getFeatureFlag('test-flag', 'user-5'),
      ])

      await posthog.waitForLocalEvaluationReady()

      expect(mockCacheProvider.getFlagDefinitions).toHaveBeenCalledTimes(1)
      results.forEach((result) => {
        expect(result).toBeDefined()
      })

      expect(mockedFetch).not.toHaveBeenCalled()
    })

    it('multiple calls during cache miss trigger single API fetch', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(undefined)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(true)
      mockedFetch.mockImplementation(apiImplementation({ localFlags: testFlagDataApiResponse }))
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      const results = await Promise.all([
        posthog.getFeatureFlag('test-flag', 'user-1'),
        posthog.getFeatureFlag('test-flag', 'user-2'),
        posthog.getAllFlags('user-3'),
      ])

      await posthog.waitForLocalEvaluationReady()

      expect(mockedFetch).toHaveBeenCalledTimes(1)
      results.forEach((result) => {
        expect(result).toBeDefined()
      })
    })

    it('subsequent calls after successful load skip cache and API checks entirely', async () => {
      mockCacheProvider.getFlagDefinitions.mockReturnValue(testFlagData)
      mockCacheProvider.shouldFetchFlagDefinitions.mockResolvedValue(false)

      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: mockCacheProvider,
        fetchRetryCount: 0,
      })

      await posthog.waitForLocalEvaluationReady()

      mockCacheProvider.getFlagDefinitions.mockClear()
      mockCacheProvider.shouldFetchFlagDefinitions.mockClear()
      mockedFetch.mockClear()

      await posthog.getFeatureFlag('test-flag', 'user-1')
      await posthog.getAllFlags('user-2')
      await posthog.getFeatureFlag('test-flag', 'user-3')

      expect(mockCacheProvider.getFlagDefinitions).not.toHaveBeenCalled()
      expect(mockCacheProvider.shouldFetchFlagDefinitions).not.toHaveBeenCalled()
      expect(mockedFetch).not.toHaveBeenCalled()
    })
  })
})
