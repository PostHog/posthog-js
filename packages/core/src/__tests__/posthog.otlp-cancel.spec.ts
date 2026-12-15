import { createTestClient, PostHogCoreTestClient, PostHogCoreTestClientMocks } from '@/testing'

describe('cancelling OTLP sends', () => {
  let posthog: PostHogCoreTestClient
  let mocks: PostHogCoreTestClientMocks

  const cancel = (): void => (posthog as any).cancelOtlpSends(new Error('deadline'))
  const send = (): ReturnType<PostHogCoreTestClient['_sendLogsBatch']> =>
    posthog._sendLogsBatch({ resourceLogs: [] } as any)

  beforeEach(() => {
    ;[posthog, mocks] = createTestClient('TEST_API_KEY', {
      host: 'http://example.com',
      preloadFeatureFlags: false,
      disableCompression: true,
      fetchRetryCount: 3,
      fetchRetryDelay: 3000,
    })
  })

  it('ends a send in flight as retry-later', async () => {
    mocks.fetch.mockReturnValue(new Promise(() => {}))

    const pending = send()
    await vi.advanceTimersByTimeAsync(0)
    cancel()

    expect(await pending).toMatchObject({ kind: 'retry-later', cancelled: true })
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it('ends the wait between retries without another attempt', async () => {
    mocks.fetch.mockRejectedValue(new Error('connection refused'))

    const pending = send()
    await vi.advanceTimersByTimeAsync(0)
    cancel()

    expect(await pending).toMatchObject({ kind: 'retry-later' })
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it('cancels a send that was compressing when cancelled, even once resumed', async () => {
    const [client, clientMocks] = createTestClient('TEST_API_KEY', {
      host: 'http://example.com',
      preloadFeatureFlags: false,
    })
    let finishCompression!: () => void
    ;(client as any).disableCompression = false
    ;(client as any).compressPayload = () =>
      new Promise((resolve) => (finishCompression = () => resolve(new Uint8Array([1]))))

    const pending = client._sendLogsBatch({ resourceLogs: [] } as any)
    await vi.advanceTimersByTimeAsync(0)
    ;(client as any).cancelOtlpSends(new Error('deadline'))
    ;(client as any).resumeOtlpSends()
    finishCompression()

    expect(await pending).toMatchObject({ kind: 'retry-later' })
    expect(clientMocks.fetch).not.toHaveBeenCalled()
  })

  it('cancels later sends until resumed', async () => {
    mocks.fetch.mockResolvedValue({ status: 200, text: () => Promise.resolve(''), json: () => Promise.resolve({}) })
    cancel()

    expect(await send()).toMatchObject({ kind: 'retry-later' })
    expect(mocks.fetch).not.toHaveBeenCalled()

    ;(posthog as any).resumeOtlpSends()

    expect(await send()).toEqual({ kind: 'ok' })
  })
})
