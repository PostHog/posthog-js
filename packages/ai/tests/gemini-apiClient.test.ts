async function loadWithGenai(exports: Record<string, unknown>) {
  vi.resetModules()
  vi.doMock('@google/genai', () => exports)
  return await import('../src/gemini/apiClient')
}

describe('readGeminiClientInternals', () => {
  afterEach(() => {
    vi.doUnmock('@google/genai')
    vi.resetModules()
  })

  test('reports continuation support when the SDK exports ContinuationInterruptedError', async () => {
    const { readGeminiClientInternals } = await loadWithGenai({ ContinuationInterruptedError: class extends Error {} })

    expect(readGeminiClientInternals({}).supportsContinuation).toBe(true)
  })

  test('reports no continuation support when the SDK does not export ContinuationInterruptedError', async () => {
    const { readGeminiClientInternals } = await loadWithGenai({})

    expect(readGeminiClientInternals({ apiClient: { getTimeout() {} } }).supportsContinuation).toBe(false)
  })

  test('reads the client timeout from the api client options', async () => {
    const { readGeminiClientInternals } = await loadWithGenai({})
    const client = { apiClient: { clientOptions: { httpOptions: { timeout: 1234 } } } }

    expect(readGeminiClientInternals(client).timeout).toBe(1234)
  })

  test('reports no timeout for a client without an api client', async () => {
    const { readGeminiClientInternals } = await loadWithGenai({})

    expect(readGeminiClientInternals({}).timeout).toBeUndefined()
  })

  test('ignores a timeout that is not a number', async () => {
    const { readGeminiClientInternals } = await loadWithGenai({})
    const client = { apiClient: { clientOptions: { httpOptions: { timeout: '1234' } } } }

    expect(readGeminiClientInternals(client).timeout).toBeUndefined()
  })
})
