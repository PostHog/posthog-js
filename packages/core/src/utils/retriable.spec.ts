import { retriable } from './index'

describe('retriable', () => {
  it('skips the wait and the next attempt when the retry check aborts the signal', async () => {
    const controller = new AbortController()
    const fn = vi.fn().mockRejectedValue(new Error('down'))

    const result = retriable(fn, {
      retryCount: 3,
      retryDelay: 3000,
      signal: controller.signal,
      retryCheck: () => {
        controller.abort()
        return true
      },
    })

    await expect(result).rejects.toThrow('down')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
