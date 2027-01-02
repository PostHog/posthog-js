/**
 * @vitest-environment jsdom
 */

import type { PostHogOptions } from '../src/types'

describe('PostHogWeb storage', () => {
  let fetch: vi.Mock

  beforeEach(() => {
    // the storage module caches the stores it found, so each test loads a fresh copy
    vi.resetModules()
    ;(global as any).window.fetch = fetch = vi.fn(async () => ({
      status: 200,
      json: () => Promise.resolve({ status: 'ok' }),
    }))
  })

  // browsers throw on reading `window.localStorage` when storage is blocked, for example in a
  // sandboxed iframe or when the user blocks cookies
  const blockStorage = (name: 'localStorage' | 'sessionStorage'): void => {
    Object.defineProperty(window, name, {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
  }

  afterEach(() => {
    delete (window as any).localStorage
    delete (window as any).sessionStorage
  })

  it.each<[PostHogOptions['persistence'], 'localStorage' | 'sessionStorage']>([
    ['localStorage', 'localStorage'],
    ['localStorage', 'sessionStorage'],
    ['sessionStorage', 'sessionStorage'],
    ['memory', 'localStorage'],
  ])('should keep working with %s persistence when %s is blocked', async (persistence, blocked) => {
    blockStorage(blocked)
    const { PostHog } = await import('../src')

    const posthog = new PostHog('TEST_API_KEY', { persistence, flushAt: 1, preloadFeatureFlags: false })
    posthog.capture('test')

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetch.mock.calls[0][1].body).batch[0].event).toEqual('test')
  })
})
