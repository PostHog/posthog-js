import { PostHog } from '@/entrypoints/index.node'
import { PostHogOptions } from '@/types'
import { apiImplementation, apiImplementationV4, waitForPromises } from './utils'
import { PostHogV2FlagsResponse, FeatureFlagError, MINIMAL_FLAG_CALLED_EVENT_CAMPAIGN_PROPERTIES } from '@posthog/core'

vi.spyOn(console, 'debug').mockImplementation()

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

const posthogImmediateResolveOptions: PostHogOptions = {
  fetchRetryCount: 0,
  featureFlagsRequestMaxRetries: 0,
}

describe('flags v2', () => {
  describe('getFeatureFlag v2', () => {
    it('returns undefined if the flag is not found', async () => {
      const flagsResponse: PostHogV2FlagsResponse = {
        flags: {},
        errorsWhileComputingFlags: false,
        requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
        evaluatedAt: 1640995200000,
      }
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })
      let capturedMessage: any
      posthog.on('capture', (message) => {
        capturedMessage = message
      })

      const result = await posthog.getFeatureFlag('non-existent-flag', 'some-distinct-id')

      expect(result).toBe(undefined)
      expect(mockedFetch).toHaveBeenCalledWith('http://example.com/flags/?v=4', expect.any(Object))

      await waitForPromises()
      expect(capturedMessage).toMatchObject({
        distinct_id: 'some-distinct-id',
        event: '$feature_flag_called',
        properties: {
          '$feature/non-existent-flag': undefined,
          $feature_flag: 'non-existent-flag',
          $feature_flag_response: undefined,
          $feature_flag_request_id: '0152a345-295f-4fba-adac-2e6ea9c91082',
          $feature_flag_evaluated_at: expect.any(Number),
          locally_evaluated: false,
        },
      })
    })

    it.each([
      {
        key: 'variant-flag',
        expectedResponse: 'variant-value',
        expectedReason: 'Matched condition set 3',
        expectedId: 2,
        expectedVersion: 23,
      },
      {
        key: 'boolean-flag',
        expectedResponse: true,
        expectedReason: 'Matched condition set 1',
        expectedId: 1,
        expectedVersion: 12,
      },
      {
        key: 'non-matching-flag',
        expectedResponse: false,
        expectedReason: 'Did not match any condition',
        expectedId: 3,
        expectedVersion: 2,
      },
    ])(
      'captures a feature flag called event with extra metadata when the flag is found',
      async ({ key, expectedResponse, expectedReason, expectedId, expectedVersion }) => {
        const flagsResponse: PostHogV2FlagsResponse = {
          flags: {
            'variant-flag': {
              key: 'variant-flag',
              enabled: true,
              variant: 'variant-value',
              reason: {
                code: 'variant',
                condition_index: 2,
                description: 'Matched condition set 3',
              },
              metadata: {
                id: 2,
                version: 23,
                payload: '{"key": "value"}',
                description: 'description',
              },
            },
            'boolean-flag': {
              key: 'boolean-flag',
              enabled: true,
              variant: undefined,
              reason: {
                code: 'boolean',
                condition_index: 1,
                description: 'Matched condition set 1',
              },
              metadata: {
                id: 1,
                version: 12,
                payload: undefined,
                description: 'description',
              },
            },
            'non-matching-flag': {
              key: 'non-matching-flag',
              enabled: false,
              variant: undefined,
              reason: {
                code: 'boolean',
                condition_index: 1,
                description: 'Did not match any condition',
              },
              metadata: {
                id: 3,
                version: 2,
                payload: undefined,
                description: 'description',
              },
            },
          },
          errorsWhileComputingFlags: false,
          requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
          evaluatedAt: 1640995200000,
        }
        mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

        const posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          ...posthogImmediateResolveOptions,
        })
        let capturedMessage: any
        posthog.on('capture', (message) => {
          capturedMessage = message
        })

        const result = await posthog.getFeatureFlag(key, 'some-distinct-id')

        expect(result).toBe(expectedResponse)
        expect(mockedFetch).toHaveBeenCalledWith('http://example.com/flags/?v=4', expect.any(Object))

        await waitForPromises()
        expect(capturedMessage).toMatchObject({
          distinct_id: 'some-distinct-id',
          event: '$feature_flag_called',
          properties: {
            [`$feature/${key}`]: expectedResponse,
            $feature_flag: key,
            $feature_flag_response: expectedResponse,
            $feature_flag_id: expectedId,
            $feature_flag_version: expectedVersion,
            $feature_flag_reason: expectedReason,
            $feature_flag_request_id: '0152a345-295f-4fba-adac-2e6ea9c91082',
            $feature_flag_evaluated_at: expect.any(Number),
            locally_evaluated: false,
          },
        })
      }
    )

    describe('getFeatureFlagPayload v2', () => {
      it('returns payload', async () => {
        mockedFetch.mockImplementation(
          apiImplementationV4({
            flags: {
              'flag-with-payload': {
                key: 'flag-with-payload',
                enabled: true,
                variant: undefined,
                reason: {
                  code: 'boolean',
                  condition_index: 1,
                  description: 'Matched condition set 2',
                },
                metadata: {
                  id: 1,
                  version: 12,
                  payload: '[0, 1, 2]',
                  description: 'description',
                },
              },
            },
            errorsWhileComputingFlags: false,
          })
        )

        const posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          ...posthogImmediateResolveOptions,
        })
        let capturedMessage: any
        posthog.on('capture', (message) => {
          capturedMessage = message
        })

        const result = await posthog.getFeatureFlagPayload('flag-with-payload', 'some-distinct-id')

        expect(result).toEqual([0, 1, 2])
        expect(mockedFetch).toHaveBeenCalledWith('http://example.com/flags/?v=4', expect.any(Object))

        await waitForPromises()
        expect(capturedMessage).toBeUndefined()
      })
    })
  })

  describe('error handling', () => {
    let posthog: PostHog
    describe.each([
      {
        case: 'HTTP error response',
        status: 400,
        json: vi.fn().mockResolvedValue({ error: 'error response' }),
        expectedError: 'unknown_error',
      },
      {
        case: 'JSON error response',
        status: 200,
        json: vi.fn().mockResolvedValue({ error: 'error response' }),
        expectedError: 'flag_missing',
      },
      {
        case: 'undefined response',
        status: 200,
        json: vi.fn().mockResolvedValue(undefined),
        expectedError: 'unknown_error',
      },
      {
        case: 'null response',
        status: 200,
        json: vi.fn().mockResolvedValue(null),
        expectedError: 'unknown_error',
      },
      {
        case: 'empty response',
        status: 200,
        json: vi.fn().mockResolvedValue({}),
        expectedError: 'flag_missing',
      },
      {
        case: 'response without flags',
        status: 200,
        json: vi.fn().mockResolvedValue({ errorsWhileComputingFlags: false, requestId: 'request-id' }),
        expectedError: 'flag_missing',
      },
      {
        case: 'response with null flags',
        status: 200,
        json: vi.fn().mockResolvedValue({ flags: null, errorsWhileComputingFlags: false, requestId: 'request-id' }),
        expectedError: 'unknown_error',
      },
      {
        case: 'response with string flags',
        status: 200,
        json: vi.fn().mockResolvedValue({ flags: 'not-an-object', errorsWhileComputingFlags: false }),
        expectedError: 'unknown_error',
      },
      {
        case: 'response with array flags',
        status: 200,
        json: vi.fn().mockResolvedValue({
          flags: [{ key: 'error-flag', enabled: true, variant: undefined, reason: undefined, metadata: {} }],
          errorsWhileComputingFlags: false,
        }),
        expectedError: 'unknown_error',
      },
      {
        case: 'response with number flags',
        status: 200,
        json: vi.fn().mockResolvedValue({ flags: 5, errorsWhileComputingFlags: false }),
        expectedError: 'unknown_error',
      },
      {
        case: 'network error',
        status: undefined,
        json: vi.fn(),
        expectedError: 'unknown_error',
      },
      {
        case: 'invalid JSON',
        status: 200,
        json: vi.fn().mockRejectedValue(new Error('Invalid JSON')),
        expectedError: 'unknown_error',
      },
    ])('when $case', ({ status, json, expectedError }) => {
      beforeEach(() => {
        posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          ...posthogImmediateResolveOptions,
        })
        mockedFetch.mockImplementation(
          status === undefined
            ? () => Promise.reject(new Error('Network error'))
            : apiImplementationV4({ status, json })
        )
      })

      afterEach(async () => {
        expect(json).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
        await posthog.shutdown()
      })

      it('getFeatureFlag returns undefined', async () => {
        expect(await posthog.getFeatureFlag('error-flag', 'some-distinct-id')).toBe(undefined)
      })

      it('isFeatureEnabled returns undefined', async () => {
        expect(await posthog.isFeatureEnabled('error-flag', 'some-distinct-id')).toBe(undefined)
      })

      it('getFeatureFlagPayload returns undefined', async () => {
        expect(await posthog.getFeatureFlagPayload('error-flag', 'some-distinct-id')).toBe(undefined)
      })

      it('getFeatureFlagResult returns undefined', async () => {
        expect(await posthog.getFeatureFlagResult('error-flag', 'some-distinct-id')).toBe(undefined)
      })

      it('evaluateFlags returns an empty snapshot', async () => {
        const flags = await posthog.evaluateFlags('some-distinct-id')
        expect(flags.keys).toEqual([])
        expect(flags.isEnabled('error-flag')).toBe(false)
        expect(flags.getFlag('error-flag')).toBe(undefined)
      })

      it('capture with sendFeatureFlags sends the event without flag properties', async () => {
        let capturedMessage: any
        posthog.on('capture', (message) => {
          capturedMessage = message
        })

        posthog.capture({ distinctId: 'some-distinct-id', event: 'test-event', sendFeatureFlags: true })
        await waitForPromises()
        expect(capturedMessage).toBeDefined()
        expect(capturedMessage.event).toBe('test-event')
        expect(Object.keys(capturedMessage.properties).filter((key) => key.startsWith('$feature/'))).toEqual([])
      })

      it('getAllFlags returns empty object', async () => {
        expect(await posthog.getAllFlags('some-distinct-id')).toEqual({})
      })

      it('getAllFlagsAndPayloads returns object with empty flags and payloads', async () => {
        expect(await posthog.getAllFlagsAndPayloads('some-distinct-id')).toEqual({
          featureFlags: {},
          featureFlagPayloads: {},
        })
      })

      it('captures event with the response-specific $feature_flag_error', async () => {
        let capturedMessage: any
        posthog.on('capture', (message) => {
          capturedMessage = message
        })

        await posthog.getFeatureFlag('error-flag', 'some-distinct-id')
        await waitForPromises()
        expect(capturedMessage).toBeDefined()
        expect(capturedMessage.event).toBe('$feature_flag_called')
        expect(capturedMessage.properties.$feature_flag_error).toBe(expectedError)
      })
    })

    it('reports a response with non-object flags to error listeners when debug is off', async () => {
      posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })
      mockedFetch.mockImplementation(
        apiImplementationV4({
          status: 200,
          json: vi.fn().mockResolvedValue({ flags: null, errorsWhileComputingFlags: false }),
        })
      )
      const errorHandler = vi.fn()
      posthog.on('error', errorHandler)

      expect(await posthog.getAllFlags('some-distinct-id')).toEqual({})
      expect(errorHandler).toHaveBeenCalledTimes(1)
      expect(await posthog.getFeatureFlag('error-flag', 'some-distinct-id')).toBe(undefined)
      expect(errorHandler).toHaveBeenCalledTimes(2)
      for (const [error] of errorHandler.mock.calls) {
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toContain('non-object `flags` field')
      }
      await posthog.shutdown()
    })
  })
})

describe('flags v1', () => {
  describe('getFeatureFlag v1', () => {
    it('returns undefined if the flag is not found', async () => {
      mockedFetch.mockImplementation(apiImplementation({ decideFlags: {} }))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })
      let capturedMessage: any
      posthog.on('capture', (message) => {
        capturedMessage = message
      })

      const result = await posthog.getFeatureFlag('non-existent-flag', 'some-distinct-id')

      expect(result).toBe(undefined)
      expect(mockedFetch).toHaveBeenCalledWith('http://example.com/flags/?v=4', expect.any(Object))

      await waitForPromises()
      expect(capturedMessage).toMatchObject({
        distinct_id: 'some-distinct-id',
        event: '$feature_flag_called',
        properties: {
          '$feature/non-existent-flag': undefined,
          $feature_flag: 'non-existent-flag',
          $feature_flag_response: undefined,
          locally_evaluated: false,
        },
      })
    })
  })

  describe('getFeatureFlagPayload v1', () => {
    it('returns payload', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          decideFlags: {
            'flag-with-payload': true,
          },
          flagsPayloads: {
            'flag-with-payload': [0, 1, 2],
          },
        })
      )

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        ...posthogImmediateResolveOptions,
      })
      let capturedMessage: any = undefined
      posthog.on('capture', (message) => {
        capturedMessage = message
      })

      const result = await posthog.getFeatureFlagPayload('flag-with-payload', 'some-distinct-id')

      expect(result).toEqual([0, 1, 2])
      expect(mockedFetch).toHaveBeenCalledWith('http://example.com/flags/?v=4', expect.any(Object))

      await waitForPromises()
      expect(capturedMessage).toBeUndefined()
    })
  })
})

describe('feature flag error tracking', () => {
  it('sets $feature_flag_error to flag_missing when flag is not in response', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {},
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('non-existent-flag', 'some-distinct-id')

    expect(result).toBe(undefined)

    await waitForPromises()
    expect(capturedMessage.properties.$feature_flag_error).toBe(FeatureFlagError.FLAG_MISSING)
  })

  it('sets $feature_flag_error to errors_while_computing_flags when errorsWhileComputingFlags is true', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'some-flag': {
          key: 'some-flag',
          enabled: true,
          variant: undefined,
          reason: {
            code: 'boolean',
            condition_index: 1,
            description: 'Matched condition set 1',
          },
          metadata: {
            id: 1,
            version: 1,
            payload: undefined,
            description: 'description',
          },
        },
      },
      errorsWhileComputingFlags: true,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('some-flag', 'some-distinct-id')

    expect(result).toBe(true)

    await waitForPromises()
    expect(capturedMessage.properties.$feature_flag_error).toBe(FeatureFlagError.ERRORS_WHILE_COMPUTING)
  })

  it('sets $feature_flag_error to quota_limited when quota limited', async () => {
    // When quota limited, the core library returns empty flags but preserves quotaLimited info
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {},
      errorsWhileComputingFlags: false,
      quotaLimited: ['feature_flags'],
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('some-flag', 'some-distinct-id')

    // Flag is undefined because quota limiting returns empty flags
    expect(result).toBe(undefined)

    await waitForPromises()
    // Both quota_limited and flag_missing are reported since the flag is not in the empty response
    expect(capturedMessage.properties.$feature_flag_error).toBe(
      `${FeatureFlagError.QUOTA_LIMITED},${FeatureFlagError.FLAG_MISSING}`
    )
  })

  it('sets $feature_flag_error to unknown_error when request fails completely', async () => {
    mockedFetch.mockImplementation(() => Promise.reject(new Error('Network error')))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('some-flag', 'some-distinct-id')

    expect(result).toBe(undefined)

    await waitForPromises()
    expect(capturedMessage.properties.$feature_flag_error).toBe(FeatureFlagError.UNKNOWN_ERROR)
  })

  it('joins multiple errors with commas', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {},
      errorsWhileComputingFlags: true,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('missing-flag', 'some-distinct-id')

    expect(result).toBe(undefined)

    await waitForPromises()
    // Should contain both errors joined with commas
    expect(capturedMessage.properties.$feature_flag_error).toBe(
      `${FeatureFlagError.ERRORS_WHILE_COMPUTING},${FeatureFlagError.FLAG_MISSING}`
    )
  })

  it('does not set $feature_flag_error when there are no errors', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'some-flag': {
          key: 'some-flag',
          enabled: true,
          variant: undefined,
          reason: {
            code: 'boolean',
            condition_index: 1,
            description: 'Matched condition set 1',
          },
          metadata: {
            id: 1,
            version: 1,
            payload: undefined,
            description: 'description',
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('some-flag', 'some-distinct-id')

    expect(result).toBe(true)

    await waitForPromises()
    expect(capturedMessage.properties.$feature_flag_error).toBeUndefined()
  })

  it('does not capture events when sendFeatureFlagEvents is false', async () => {
    mockedFetch.mockImplementation(() => Promise.reject(new Error('Network error')))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    const result = await posthog.getFeatureFlag('some-flag', 'some-distinct-id', {
      sendFeatureFlagEvents: false,
    })

    expect(result).toBe(undefined)

    await waitForPromises()
    expect(capturedMessage).toBeUndefined()
  })
})

describe('getFeatureFlagResult', () => {
  it('returns flag result including parsed payload', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'test-flag': {
          key: 'test-flag',
          enabled: true,
          variant: 'variant-a',
          reason: {
            code: 'variant',
            condition_index: 2,
            description: 'Matched condition set 3',
          },
          metadata: {
            id: 42,
            version: 5,
            payload: '{"discount": 20}',
            description: 'Test flag description',
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')

    expect(result).toEqual({
      key: 'test-flag',
      enabled: true,
      variant: 'variant-a',
      payload: { discount: 20 },
      reason: 'Matched condition set 3',
      reasonCode: 'variant',
    })
  })

  it('returns raw string payload when JSON parsing fails', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'test-flag': {
          key: 'test-flag',
          enabled: true,
          variant: undefined,
          reason: undefined,
          metadata: {
            id: 42,
            version: 1,
            payload: 'not valid json {{{',
            description: undefined,
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')

    expect(result).toEqual({
      key: 'test-flag',
      enabled: true,
      variant: undefined,
      payload: 'not valid json {{{',
    })

    await posthog.shutdown()
  })

  it('returns undefined when flag is not found', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {},
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('non-existent-flag', 'some-distinct-id')

    expect(result).toBeUndefined()
  })

  it('returns result for simple boolean flag without variant or payload', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'boolean-flag': {
          key: 'boolean-flag',
          enabled: true,
          variant: undefined,
          reason: {
            code: 'boolean',
            condition_index: 0,
            description: 'Matched condition set 1',
          },
          metadata: {
            id: 1,
            version: 1,
            payload: undefined,
            description: undefined,
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('boolean-flag', 'some-distinct-id')

    expect(result?.enabled).toBe(true)
    expect(result?.variant).toBeUndefined()
    expect(result?.payload).toBeUndefined()
  })

  it('normalizes null variant from the API to undefined', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'boolean-flag': {
          key: 'boolean-flag',
          enabled: true,
          // The flags API serializes missing variants as null
          variant: null as unknown as undefined,
          reason: undefined,
          metadata: undefined,
        },
      },
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('boolean-flag', 'some-distinct-id')

    expect(result).toEqual({
      key: 'boolean-flag',
      enabled: true,
      variant: undefined,
      payload: undefined,
    })
  })

  it.each([
    { code: 'flag_disabled', condition_index: undefined, description: 'Flag switched off' },
    { code: 'flag_disabled', condition_index: undefined, description: undefined },
  ])('exposes remote evaluation reason $code / $description', async (reason) => {
    mockedFetch.mockImplementation(
      apiImplementationV4({
        flags: { 'test-flag': { key: 'test-flag', enabled: false, variant: undefined, metadata: undefined, reason } },
        errorsWhileComputingFlags: false,
      })
    )
    const posthog = new PostHog('TEST_API_KEY', { host: 'http://example.com', ...posthogImmediateResolveOptions })
    const result = await posthog.getFeatureFlagResult('test-flag', 'user', { sendFeatureFlagEvents: false })
    expect(result).toMatchObject({ enabled: false, reason: reason.description ?? reason.code, reasonCode: reason.code })
    await posthog.shutdown()
  })

  it('returns disabled result when conditions do not match', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'disabled-flag': {
          key: 'disabled-flag',
          enabled: false,
          variant: undefined,
          reason: {
            code: 'no_condition_match',
            condition_index: undefined,
            description: 'No conditions matched',
          },
          metadata: {
            id: 5,
            version: 2,
            payload: undefined,
            description: 'A flag that did not match',
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: '0152a345-295f-4fba-adac-2e6ea9c91082',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    const result = await posthog.getFeatureFlagResult('disabled-flag', 'some-distinct-id')

    expect(result).toEqual({
      key: 'disabled-flag',
      enabled: false,
      variant: undefined,
      payload: undefined,
      reason: 'No conditions matched',
      reasonCode: 'no_condition_match',
    })
  })

  it('captures $feature_flag_called event with result', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'test-flag': {
          key: 'test-flag',
          enabled: true,
          variant: 'control',
          reason: {
            code: 'variant',
            condition_index: 1,
            description: 'Matched condition set 2',
          },
          metadata: {
            id: 10,
            version: 3,
            payload: '{"value": 100}',
            description: 'description',
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: 'test-request-id',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')

    await waitForPromises()
    expect(capturedMessage).toMatchObject({
      distinct_id: 'some-distinct-id',
      event: '$feature_flag_called',
      properties: {
        '$feature/test-flag': 'control',
        $feature_flag: 'test-flag',
        $feature_flag_response: 'control',
        $feature_flag_id: 10,
        $feature_flag_version: 3,
        $feature_flag_reason: 'Matched condition set 2',
        $feature_flag_request_id: 'test-request-id',
        locally_evaluated: false,
      },
    })
  })

  it.each([
    ['sends true when the server reports has_experiment true', true],
    ['sends false when the server reports has_experiment false', false],
    ['omits the property when the server omits has_experiment', undefined],
  ])('$feature_flag_has_experiment: %s', async (_, hasExperiment) => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'test-flag': {
          key: 'test-flag',
          enabled: true,
          variant: undefined,
          reason: {
            code: 'condition_match',
            condition_index: 0,
            description: 'Matched condition set 1',
          },
          metadata: {
            id: 10,
            version: 3,
            payload: undefined,
            description: 'description',
            ...(hasExperiment === undefined ? {} : { has_experiment: hasExperiment }),
          },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: 'test-request-id',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')

    await waitForPromises()
    expect(capturedMessage.event).toBe('$feature_flag_called')
    if (hasExperiment === undefined) {
      expect(capturedMessage.properties).not.toHaveProperty('$feature_flag_has_experiment')
    } else {
      expect(capturedMessage.properties.$feature_flag_has_experiment).toBe(hasExperiment)
    }
  })

  it('does not capture event when sendFeatureFlagEvents is false', async () => {
    const flagsResponse: PostHogV2FlagsResponse = {
      flags: {
        'test-flag': {
          key: 'test-flag',
          enabled: true,
          variant: undefined,
          reason: { code: 'boolean', condition_index: 0, description: 'Matched' },
          metadata: { id: 1, version: 1, payload: undefined, description: undefined },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: 'test-request-id',
      evaluatedAt: 1640995200000,
    }
    mockedFetch.mockImplementation(apiImplementationV4(flagsResponse))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })
    let capturedMessage: any
    posthog.on('capture', (message) => {
      capturedMessage = message
    })

    await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id', {
      sendFeatureFlagEvents: false,
    })

    await waitForPromises()
    expect(capturedMessage).toBeUndefined()
  })

  it('returns override result when flag is overridden', async () => {
    mockedFetch.mockImplementation(apiImplementationV4({ flags: {}, errorsWhileComputingFlags: false }))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    posthog.overrideFeatureFlags({
      flags: { 'overridden-flag': 'override-variant' },
      payloads: { 'overridden-flag': { custom: 'payload' } },
    })

    const result = await posthog.getFeatureFlagResult('overridden-flag', 'some-distinct-id')

    expect(result).toEqual({
      key: 'overridden-flag',
      enabled: true,
      variant: 'override-variant',
      payload: { custom: 'payload' },
    })
  })

  it('returns disabled result when flag is overridden to false', async () => {
    mockedFetch.mockImplementation(apiImplementationV4({ flags: {}, errorsWhileComputingFlags: false }))

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    posthog.overrideFeatureFlags({
      flags: { 'disabled-override-flag': false },
    })

    const result = await posthog.getFeatureFlagResult('disabled-override-flag', 'some-distinct-id')

    expect(result).toEqual({
      key: 'disabled-override-flag',
      enabled: false,
      variant: undefined,
      payload: undefined,
    })
  })

  it('returns undefined when flag is overridden to undefined (simulates missing flag)', async () => {
    mockedFetch.mockImplementation(
      apiImplementationV4({
        flags: {
          'undefined-override-flag': {
            key: 'undefined-override-flag',
            enabled: true,
            variant: undefined,
            reason: undefined,
            metadata: { id: 1, version: 1, payload: '{"discount": 15}', description: undefined },
          },
        },
        errorsWhileComputingFlags: false,
      })
    )

    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
    })

    expect(await posthog.getFeatureFlagResult('undefined-override-flag', 'some-distinct-id')).toEqual({
      key: 'undefined-override-flag',
      enabled: true,
      variant: undefined,
      payload: { discount: 15 },
    })

    posthog.overrideFeatureFlags({
      flags: { 'undefined-override-flag': undefined as any },
    })

    const result = await posthog.getFeatureFlagResult('undefined-override-flag', 'some-distinct-id')

    expect(result).toBeUndefined()
  })

  describe('local evaluation', () => {
    it.each([true, false])(
      'exposes local reason without treating every off result as disabled (active=%s)',
      async (active) => {
        mockedFetch.mockImplementation(
          apiImplementation({
            localFlags: {
              flags: [
                {
                  id: 42,
                  name: 'Local Feature',
                  key: 'local-flag',
                  active,
                  filters: { groups: [{ rollout_percentage: 0 }] },
                },
              ],
            },
          })
        )
        const posthog = new PostHog('TEST_API_KEY', {
          host: 'http://example.com',
          personalApiKey: 'TEST_PERSONAL_API_KEY',
          ...posthogImmediateResolveOptions,
        })
        const result = await posthog.getFeatureFlagResult('local-flag', 'user', {
          onlyEvaluateLocally: true,
          sendFeatureFlagEvents: false,
        })
        expect(result).toMatchObject({ enabled: false, reason: 'Evaluated locally' })
        expect(result).toHaveProperty('reasonCode', active ? undefined : 'flag_disabled')
        await posthog.shutdown()
      }
    )

    it('returns flag result with parsed payload when evaluated locally', async () => {
      const localFlags = {
        flags: [
          {
            id: 42,
            name: 'Local Feature',
            key: 'local-flag',
            active: true,
            filters: {
              groups: [
                {
                  properties: [{ key: 'region', value: ['USA'], type: 'person' }],
                  rollout_percentage: 100,
                },
              ],
              payloads: { true: '{"discount": 15}' },
            },
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags }))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      const result = await posthog.getFeatureFlagResult('local-flag', 'some-distinct-id', {
        personProperties: { region: 'USA' },
      })

      expect(result).toMatchObject({
        key: 'local-flag',
        enabled: true,
        payload: { discount: 15 },
      })

      await posthog.shutdown()
    })

    it('returns variant result when evaluated locally with multivariate flag', async () => {
      const localFlags = {
        flags: [
          {
            id: 99,
            name: 'Multivariate Flag',
            key: 'multivariate-flag',
            active: true,
            filters: {
              groups: [{ rollout_percentage: 100 }],
              multivariate: {
                variants: [
                  { key: 'control', rollout_percentage: 50 },
                  { key: 'test', rollout_percentage: 50 },
                ],
              },
              payloads: {
                control: '{"version": "control"}',
                test: '{"version": "test"}',
              },
            },
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags }))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      const result = await posthog.getFeatureFlagResult('multivariate-flag', 'test-user-id')

      expect(result).toMatchObject({
        key: 'multivariate-flag',
        enabled: true,
      })
      expect(result?.variant).toBeDefined()
      expect(['control', 'test']).toContain(result?.variant)
      const payloads = { control: { version: 'control' }, test: { version: 'test' } }
      expect(result?.payload).toEqual(payloads[result!.variant as keyof typeof payloads])

      await posthog.shutdown()
    })

    it('returns undefined when onlyEvaluateLocally is true and flag cannot be evaluated locally', async () => {
      const localFlags = {
        flags: [
          {
            id: 1,
            name: 'Cohort Flag',
            key: 'cohort-flag',
            active: true,
            filters: {
              groups: [
                {
                  properties: [{ key: 'id', value: 123, operator: undefined, type: 'cohort' }],
                  rollout_percentage: 100,
                },
              ],
            },
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags }))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      const result = await posthog.getFeatureFlagResult('cohort-flag', 'some-distinct-id', {
        onlyEvaluateLocally: true,
      })

      expect(result).toBeUndefined()

      await posthog.shutdown()
    })

    it('captures $feature_flag_called event with locally_evaluated: true', async () => {
      const localFlags = {
        flags: [
          {
            id: 55,
            name: 'Simple Flag',
            key: 'simple-flag',
            active: true,
            filters: {
              groups: [{ rollout_percentage: 100 }],
            },
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags }))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      let capturedMessage: any
      posthog.on('capture', (message) => {
        capturedMessage = message
      })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')

      await waitForPromises()
      expect(capturedMessage).toMatchObject({
        event: '$feature_flag_called',
        properties: {
          $feature_flag: 'simple-flag',
          $feature_flag_response: true,
          $feature_flag_id: 55,
          locally_evaluated: true,
        },
      })

      await posthog.shutdown()
    })

    it.each([
      ['sends true when the definition reports has_experiment true', true],
      ['sends false when the definition reports has_experiment false', false],
      ['omits the property when the definition omits has_experiment', undefined],
    ])('$feature_flag_has_experiment on local evaluation: %s', async (_, hasExperiment) => {
      const localFlags = {
        flags: [
          {
            id: 55,
            name: 'Simple Flag',
            key: 'simple-flag',
            active: true,
            filters: {
              groups: [{ rollout_percentage: 100 }],
            },
            ...(hasExperiment === undefined ? {} : { has_experiment: hasExperiment }),
          },
        ],
      }
      mockedFetch.mockImplementation(apiImplementation({ localFlags }))

      const posthog = new PostHog('TEST_API_KEY', {
        host: 'http://example.com',
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        ...posthogImmediateResolveOptions,
      })

      let capturedMessage: any
      posthog.on('capture', (message) => {
        capturedMessage = message
      })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')

      await waitForPromises()
      expect(capturedMessage.event).toBe('$feature_flag_called')
      expect(capturedMessage.properties.locally_evaluated).toBe(true)
      if (hasExperiment === undefined) {
        expect(capturedMessage.properties).not.toHaveProperty('$feature_flag_has_experiment')
      } else {
        expect(capturedMessage.properties.$feature_flag_has_experiment).toBe(hasExperiment)
      }

      await posthog.shutdown()
    })
  })
})

describe('minimal $feature_flag_called events', () => {
  const remoteFlagsResponse = (options: {
    minimalFlagCalledEvents?: boolean
    keep?: string[]
    hasExperiment?: boolean
  }): PostHogV2FlagsResponse => ({
    flags: {
      'test-flag': {
        key: 'test-flag',
        enabled: true,
        variant: undefined,
        reason: {
          code: 'condition_match',
          condition_index: 0,
          description: 'Matched condition set 1',
        },
        metadata: {
          id: 10,
          version: 3,
          payload: undefined,
          description: 'description',
          ...(options.hasExperiment === undefined ? {} : { has_experiment: options.hasExperiment }),
        },
      },
    },
    errorsWhileComputingFlags: false,
    requestId: 'minimal-request-id',
    evaluatedAt: 1640995200000,
    ...(options.minimalFlagCalledEvents === undefined
      ? {}
      : { minimalFlagCalledEvents: options.minimalFlagCalledEvents }),
    ...(options.keep === undefined ? {} : { minimalFlagCalledEventsKeep: options.keep }),
  })

  const createClient = (options: Partial<PostHogOptions> = {}): { posthog: PostHog; captured: any[] } => {
    const posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
      ...options,
    })
    const captured: any[] = []
    posthog.on('capture', (message) => captured.push(message))
    return { posthog, captured }
  }

  const findFlagCalledEvent = (captured: any[]): any => captured.find((m) => m.event === '$feature_flag_called')

  describe('remote evaluation', () => {
    it('sends exactly the allowlisted properties when gated and the flag has no experiment', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      const { posthog, captured } = createClient()
      // Super properties must be structurally excluded from the minimal event
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id', { groups: { organization: 'org-1' } })
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message).toBeDefined()
      expect(Object.keys(message.properties).sort()).toEqual(
        [
          '$feature_flag',
          '$feature_flag_response',
          '$feature_flag_has_experiment',
          '$feature_flag_id',
          '$feature_flag_version',
          '$feature_flag_reason',
          '$feature_flag_request_id',
          '$feature_flag_evaluated_at',
          'locally_evaluated',
          '$groups',
          '$is_server',
          '$geoip_disable',
          '$lib',
          '$lib_version',
        ].sort()
      )
      expect(message.properties).toMatchObject({
        $feature_flag: 'test-flag',
        $feature_flag_response: true,
        $feature_flag_has_experiment: false,
        $feature_flag_id: 10,
        $feature_flag_version: 3,
        locally_evaluated: false,
        $groups: { organization: 'org-1' },
        $is_server: true,
        $geoip_disable: true,
      })

      await posthog.shutdown()
    })

    it('strips the request URL and client device properties that a context sets', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      const { posthog, captured } = createClient()
      const requestProperties = {
        $current_url: 'https://api.example.com/api/checkout',
        $pathname: '/api/checkout',
        $browser: 'Chrome',
        $browser_version: 120,
        $os: 'Mac OS X',
        $os_name: 'macOS',
        $os_version: '14.0',
        $device_type: 'Desktop',
        $viewport_width: 1440,
        $viewport_height: 900,
      }

      await posthog.withContext({ properties: requestProperties }, () =>
        posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      )
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message).toBeDefined()
      expect(message.properties.$feature_flag_has_experiment).toBe(false)
      for (const key of Object.keys(requestProperties)) {
        expect(message.properties).not.toHaveProperty(key)
      }

      await posthog.shutdown()
    })

    it('keeps the current URL and device properties when isServer is false', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      const { posthog, captured } = createClient({ isServer: false })
      const cliProperties = {
        $current_url: 'https://app.example.com/settings',
        $os: 'Mac OS X',
        $os_version: '14.0',
        $device_type: 'Desktop',
      }
      await posthog.register(cliProperties)

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties.$feature_flag_has_experiment).toBe(false)
      expect(message.properties).not.toHaveProperty('$is_server')
      expect(message.properties).toMatchObject(cliProperties)

      await posthog.shutdown()
    })

    it.each([
      ['outside cookieless mode', {}],
      ['with cookieless_mode registered as an option', { cookieless_mode: true }],
    ])('keeps the ingestion inputs that a context sets %s', async (_, options) => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      const { posthog, captured } = createClient()
      await posthog.registerOptions(options)
      const ingestionInputs = {
        $ip: '203.0.113.7',
        $raw_user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
        $host: 'app.example.com',
        $timezone: 'Europe/Berlin',
        $cookieless_extra: 'tenant-42',
      }

      await posthog.withContext({ properties: ingestionInputs }, () =>
        posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      )
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message).toBeDefined()
      expect(message.properties.$feature_flag_has_experiment).toBe(false)
      expect(message.properties).not.toHaveProperty('$feature/test-flag')
      expect(message.properties).toMatchObject(ingestionInputs)
      expect(message.options ?? {}).toMatchObject(options)

      await posthog.shutdown()
    })

    it('keeps every campaign attribution property on the remote-evaluation minimization path', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      const { posthog, captured } = createClient()
      const campaignProperties = Object.fromEntries(
        MINIMAL_FLAG_CALLED_EVENT_CAMPAIGN_PROPERTIES.map((key) => [key, `value-for-${key}`])
      )
      await posthog.register({
        ...campaignProperties,
        $referring_domain: 'referring.example',
        $referrer: 'https://referring.example/path?private=value',
        unrelated_superproperty: 'must-be-stripped',
      })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message).toBeDefined()
      expect(message.properties).toMatchObject({
        ...campaignProperties,
        $referring_domain: 'referring.example',
      })
      expect(message.properties).not.toHaveProperty('$referrer')
      expect(message.properties).not.toHaveProperty('unrelated_superproperty')

      await posthog.shutdown()
    })

    it('sends the full event when gated but the flag has an experiment', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: true }))
      )
      const { posthog, captured } = createClient()
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({
        $feature_flag_has_experiment: true,
        super_prop: 'super_value',
        '$feature/test-flag': true,
      })

      await posthog.shutdown()
    })

    it.each([
      ['the gate field is absent', remoteFlagsResponse({ hasExperiment: false })],
      ['the gate field is false', remoteFlagsResponse({ minimalFlagCalledEvents: false, hasExperiment: false })],
      ['has_experiment is absent', remoteFlagsResponse({ minimalFlagCalledEvents: true })],
      [
        'the gate field is a truthy non-boolean value',
        remoteFlagsResponse({ minimalFlagCalledEvents: 'true' as any, hasExperiment: false }),
      ],
    ])('sends the full event when %s', async (_, response) => {
      mockedFetch.mockImplementation(apiImplementationV4(response))
      const { posthog, captured } = createClient()
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({
        super_prop: 'super_value',
        '$feature/test-flag': true,
      })

      await posthog.shutdown()
    })

    it('flips the gate off when a later flags response omits the field', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      const { posthog, captured } = createClient()

      await posthog.getFeatureFlagResult('test-flag', 'user-1')
      await waitForPromises()
      expect(findFlagCalledEvent(captured).properties).not.toHaveProperty('$feature/test-flag')

      mockedFetch.mockImplementation(apiImplementationV4(remoteFlagsResponse({ hasExperiment: false })))
      // Different distinct id so the flag-called dedup cache doesn't swallow the event
      await posthog.getFeatureFlagResult('test-flag', 'user-2')
      await waitForPromises()

      const fullMessage = captured.filter((m) => m.event === '$feature_flag_called')[1]
      expect(fullMessage.properties).toMatchObject({ '$feature/test-flag': true })

      await posthog.shutdown()
    })

    it('turns minimal events on from the keep list and keeps the listed properties the event has', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ keep: ['environment', 'not_on_event'], hasExperiment: false }))
      )
      const { posthog, captured } = createClient()
      posthog.register({ super_prop: 'super_value', environment: 'staging' })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({ $feature_flag: 'test-flag', environment: 'staging' })
      expect(message.properties).not.toHaveProperty('not_on_event')
      expect(message.properties).not.toHaveProperty('super_prop')
      expect(message.properties).not.toHaveProperty('$feature/test-flag')

      await posthog.shutdown()
    })

    it('sends the full event for an empty keep list without the gate field', async () => {
      mockedFetch.mockImplementation(apiImplementationV4(remoteFlagsResponse({ keep: [], hasExperiment: false })))
      const { posthog, captured } = createClient()
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      expect(findFlagCalledEvent(captured).properties).toMatchObject({ super_prop: 'super_value' })

      await posthog.shutdown()
    })

    it('drops the keep list when a later flags response omits it', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ keep: ['environment'], hasExperiment: false }))
      )
      const { posthog, captured } = createClient()
      posthog.register({ super_prop: 'super_value', environment: 'staging' })

      await posthog.getFeatureFlagResult('test-flag', 'user-1')
      await waitForPromises()
      expect(findFlagCalledEvent(captured).properties).not.toHaveProperty('super_prop')

      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      await posthog.getFeatureFlagResult('test-flag', 'user-2')
      await waitForPromises()

      const minimalMessage = captured.filter((m) => m.event === '$feature_flag_called')[1]
      expect(minimalMessage.properties).not.toHaveProperty('environment')

      await posthog.shutdown()
    })

    it('lets beforeSend re-add a property stripped by minimization', async () => {
      mockedFetch.mockImplementation(
        apiImplementationV4(remoteFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false }))
      )
      let beforeSendProperties: Record<string, any> | undefined
      const { posthog, captured } = createClient({
        beforeSend: (event) => {
          if (event.event === '$feature_flag_called') {
            beforeSendProperties = event.properties
            return { ...event, properties: { ...event.properties, super_prop: 're-added' } }
          }
          return event
        },
      })
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('test-flag', 'some-distinct-id')
      await waitForPromises()

      // beforeSend sees the already-minimized properties, not the pre-filter merged set
      expect(beforeSendProperties).toBeDefined()
      expect(beforeSendProperties).not.toHaveProperty('super_prop')

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({ super_prop: 're-added' })

      await posthog.shutdown()
    })
  })

  describe('local evaluation', () => {
    const localFlagsPayload = (options: {
      minimalFlagCalledEvents?: boolean
      keep?: string[]
      hasExperiment?: boolean
    }): any => ({
      flags: [
        {
          id: 55,
          name: 'Simple Flag',
          key: 'simple-flag',
          active: true,
          filters: {
            groups: [{ rollout_percentage: 100 }],
          },
          ...(options.hasExperiment === undefined ? {} : { has_experiment: options.hasExperiment }),
        },
      ],
      ...(options.minimalFlagCalledEvents === undefined
        ? {}
        : { minimal_flag_called_events: options.minimalFlagCalledEvents }),
      ...(options.keep === undefined ? {} : { minimal_flag_called_events_keep: options.keep }),
    })

    it('sends exactly the allowlisted properties when the definitions payload carries the gate', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: localFlagsPayload({ minimalFlagCalledEvents: true, hasExperiment: false }) })
      )
      const { posthog, captured } = createClient({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message).toBeDefined()
      expect(Object.keys(message.properties).sort()).toEqual(
        [
          '$feature_flag',
          '$feature_flag_response',
          '$feature_flag_has_experiment',
          '$feature_flag_id',
          '$feature_flag_reason',
          '$feature_flag_evaluated_at',
          'locally_evaluated',
          '$is_server',
          '$geoip_disable',
          '$lib',
          '$lib_version',
        ].sort()
      )
      expect(message.properties).toMatchObject({
        $feature_flag: 'simple-flag',
        $feature_flag_response: true,
        $feature_flag_has_experiment: false,
        $feature_flag_id: 55,
        locally_evaluated: true,
        $is_server: true,
      })
      // Not part of the contract allowlist, so the locally-evaluated debug scalar is stripped
      expect(message.properties).not.toHaveProperty('$feature_flag_definitions_loaded_at')

      await posthog.shutdown()
    })

    it('sends the full event when the definitions payload omits the gate', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: localFlagsPayload({ hasExperiment: false }) }))
      const { posthog, captured } = createClient({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({
        super_prop: 'super_value',
        '$feature/simple-flag': true,
        $feature_flag_definitions_loaded_at: expect.any(Number),
      })

      await posthog.shutdown()
    })

    it('reads the gate from cached definitions when the cache provider skips fetching', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: { flags: [] } }))
      const cacheProvider = {
        getFlagDefinitions: () => ({
          flags: [
            {
              id: 55,
              name: 'Simple Flag',
              key: 'simple-flag',
              active: true,
              filters: { groups: [{ rollout_percentage: 100 }] },
              has_experiment: false,
            } as any,
          ],
          groupTypeMapping: {},
          cohorts: {},
          minimalFlagCalledEvents: true,
        }),
        shouldFetchFlagDefinitions: () => false,
        onFlagDefinitionsReceived: () => {},
        shutdown: () => {},
      }
      const { posthog, captured } = createClient({
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: cacheProvider,
      })
      posthog.register({ super_prop: 'super_value' })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties.$feature_flag_has_experiment).toBe(false)
      expect(message.properties).not.toHaveProperty('super_prop')
      expect(message.properties).not.toHaveProperty('$feature/simple-flag')

      await posthog.shutdown()
    })

    it('turns minimal events on from the keep list in the definitions payload', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags: localFlagsPayload({ keep: ['environment', 'not_on_event'], hasExperiment: false }),
        })
      )
      const { posthog, captured } = createClient({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
      posthog.register({ super_prop: 'super_value', environment: 'staging' })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({ $feature_flag: 'simple-flag', environment: 'staging' })
      expect(message.properties).not.toHaveProperty('not_on_event')
      expect(message.properties).not.toHaveProperty('super_prop')

      await posthog.shutdown()
    })

    it('publishes the gate as received and the keep list to the cache provider', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: localFlagsPayload({ keep: ['environment'], hasExperiment: false }) })
      )
      const onFlagDefinitionsReceived = vi.fn()
      const { posthog } = createClient({
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: {
          getFlagDefinitions: () => undefined,
          shouldFetchFlagDefinitions: () => true,
          onFlagDefinitionsReceived,
          shutdown: () => {},
        },
      })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')

      // An older SDK that reads this entry sees no gate and sends full events.
      expect(onFlagDefinitionsReceived).toHaveBeenCalledWith(
        expect.objectContaining({
          minimal_flag_called_events: false,
          minimalFlagCalledEvents: false,
          minimal_flag_called_events_keep: ['environment'],
        })
      )

      await posthog.shutdown()
    })

    it('reads the keep list from cached definitions when the cache provider skips fetching', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: { flags: [] } }))
      const { posthog, captured } = createClient({
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: {
          getFlagDefinitions: () => ({
            ...localFlagsPayload({ keep: ['environment'], hasExperiment: false }),
            group_type_mapping: {},
            cohorts: {},
          }),
          shouldFetchFlagDefinitions: () => false,
          onFlagDefinitionsReceived: () => {},
          shutdown: () => {},
        },
      })
      posthog.register({ super_prop: 'super_value', environment: 'staging' })

      await posthog.getFeatureFlagResult('simple-flag', 'some-distinct-id')
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({ environment: 'staging' })
      expect(message.properties).not.toHaveProperty('super_prop')

      await posthog.shutdown()
    })

    it.each<[string, unknown, boolean]>([
      ['no list', undefined, false],
      ['an empty list', [], true],
      ['a list of strings', ['environment', 'realm'], true],
      ['a list with a non-string entry', ['environment', 42], false],
      ['a string in place of a list', 'environment', false],
      ['an empty string in place of a list', '', false],
      ['null in place of a list', null, false],
    ])('publishes definitions fetched with %s to the cache provider', async (_, fetched, isPublished) => {
      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: localFlagsPayload({ keep: fetched as string[], hasExperiment: false }) })
      )
      const onFlagDefinitionsReceived = vi.fn()
      const { posthog } = createClient({
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: {
          getFlagDefinitions: () => undefined,
          shouldFetchFlagDefinitions: () => true,
          onFlagDefinitionsReceived,
          shutdown: () => {},
        },
      })

      await posthog.reloadFeatureFlags()

      const published = onFlagDefinitionsReceived.mock.calls[0][0]
      expect('minimal_flag_called_events_keep' in published).toBe(isPublished)
      expect(published.minimal_flag_called_events_keep).toEqual(isPublished ? fetched : undefined)
      expect(published.minimal_flag_called_events).toBe(false)
      expect(published.minimalFlagCalledEvents).toBe(false)

      await posthog.shutdown()
    })

    it.each<[string, (list: unknown[]) => void]>([
      ['left alone', () => {}],
      ['emptied', (list) => (list.length = 0)],
      ['given a replaced entry', (list) => (list[0] = 'plan')],
    ])('keeps the cached keep list it loaded when the provider array is later %s', async (_, mutate) => {
      const keep: unknown[] = ['environment']
      mockedFetch.mockImplementation(apiImplementation({ localFlags: { flags: [] } }))
      const { posthog, captured } = createClient({
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: {
          getFlagDefinitions: () => ({
            ...localFlagsPayload({ hasExperiment: false }),
            minimal_flag_called_events_keep: keep as string[],
            group_type_mapping: {},
            cohorts: {},
          }),
          shouldFetchFlagDefinitions: () => false,
          onFlagDefinitionsReceived: () => {},
          shutdown: () => {},
        },
      })
      await posthog.reloadFeatureFlags()

      mutate(keep)
      posthog.capture({
        distinctId: 'user-1',
        event: '$feature_flag_called',
        properties: {
          $feature_flag: 'simple-flag',
          $feature_flag_has_experiment: false,
          environment: 'staging',
          plan: 'team',
        },
      })
      await waitForPromises()

      const message = findFlagCalledEvent(captured)
      expect(message.properties).toMatchObject({ environment: 'staging' })
      expect(message.properties).not.toHaveProperty('plan')

      await posthog.shutdown()
    })

    it('sends the full event for cached definitions whose keep list is an empty slot', async () => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: { flags: [] } }))
      const { posthog, captured } = createClient({
        personalApiKey: 'TEST_PERSONAL_API_KEY',
        flagDefinitionCacheProvider: {
          getFlagDefinitions: () => ({
            ...localFlagsPayload({ keep: Array(1), hasExperiment: false }),
            group_type_mapping: {},
            cohorts: {},
          }),
          shouldFetchFlagDefinitions: () => false,
          onFlagDefinitionsReceived: () => {},
          shutdown: () => {},
        },
      })
      await posthog.reloadFeatureFlags()

      posthog.capture({
        distinctId: 'user-1',
        event: '$feature_flag_called',
        properties: { $feature_flag: 'simple-flag', $feature_flag_has_experiment: false, plan: 'team' },
      })
      await waitForPromises()

      expect(findFlagCalledEvent(captured).properties).toMatchObject({ plan: 'team' })

      await posthog.shutdown()
    })

    it.each([
      ['keeps the keep list when a definitions reload is not modified', { localFlagsStatus: 304 }, true],
      ['keeps the keep list when a definitions reload is unauthorized', { localFlagsStatus: 401 }, true],
      ['drops the keep list when a definitions reload is quota limited', { localFlagsStatus: 402 }, false],
      [
        'drops the keep list when a definitions reload omits it',
        { localFlags: localFlagsPayload({ hasExperiment: false }) },
        false,
      ],
    ])('%s', async (_, reload, staysMinimal) => {
      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: localFlagsPayload({ keep: ['environment'], hasExperiment: false }) })
      )
      const { posthog, captured } = createClient({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
      await posthog.reloadFeatureFlags()
      const captureFlagCalled = (distinctId: string): void =>
        posthog.capture({
          distinctId,
          event: '$feature_flag_called',
          properties: {
            $feature_flag: 'simple-flag',
            $feature_flag_has_experiment: false,
            environment: 'staging',
            plan: 'team',
          },
        })

      captureFlagCalled('user-1')
      mockedFetch.mockImplementation(apiImplementation(reload))
      await posthog.reloadFeatureFlags()
      captureFlagCalled('user-2')
      await waitForPromises()

      const [before, after] = captured.filter((m) => m.event === '$feature_flag_called')
      expect(before.properties).toMatchObject({ environment: 'staging' })
      expect(before.properties).not.toHaveProperty('plan')
      expect(after.properties).toMatchObject({ environment: 'staging' })
      expect('plan' in after.properties).toBe(!staysMinimal)

      await posthog.shutdown()
    })

    it('flips the gate off when a later local-evaluation reload omits the field', async () => {
      mockedFetch.mockImplementation(
        apiImplementation({ localFlags: localFlagsPayload({ minimalFlagCalledEvents: true, hasExperiment: false }) })
      )
      const { posthog, captured } = createClient({ personalApiKey: 'TEST_PERSONAL_API_KEY' })

      await posthog.getFeatureFlagResult('simple-flag', 'user-1')
      await waitForPromises()
      expect(findFlagCalledEvent(captured).properties).not.toHaveProperty('$feature/simple-flag')

      mockedFetch.mockImplementation(apiImplementation({ localFlags: localFlagsPayload({ hasExperiment: false }) }))
      await posthog.reloadFeatureFlags()
      // Different distinct id so the flag-called dedup cache doesn't swallow the event
      await posthog.getFeatureFlagResult('simple-flag', 'user-2')
      await waitForPromises()

      const fullMessage = captured.filter((m) => m.event === '$feature_flag_called')[1]
      expect(fullMessage.properties).toMatchObject({ '$feature/simple-flag': true })

      await posthog.shutdown()
    })
  })
})
