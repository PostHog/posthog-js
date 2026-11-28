/* oxlint-disable compat/compat */
const mock = vi.hoisted(() => ({
  nativeModule: {} as { setSessionReplayMinimumDuration?: (minimumDurationMs: number | null) => Promise<void> },
}))

vi.mock('react-native', () => ({
  NativeModules: { PosthogReactNativePlugin: mock.nativeModule },
  NativeEventEmitter: class {},
  Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
}))

import PostHogReactNativePlugin, { setSessionReplayMinimumDuration } from '../index'

const { nativeModule } = mock

describe('setSessionReplayMinimumDuration', () => {
  it.each([5000, 0, null])('forwards %p to the native module', async (minimumDurationMs) => {
    nativeModule.setSessionReplayMinimumDuration = vi.fn(() => Promise.resolve())

    await setSessionReplayMinimumDuration(minimumDurationMs)

    expect(nativeModule.setSessionReplayMinimumDuration).toHaveBeenCalledWith(minimumDurationMs)
  })

  it('the default export exposes it', async () => {
    nativeModule.setSessionReplayMinimumDuration = vi.fn(() => Promise.resolve())

    await PostHogReactNativePlugin.setSessionReplayMinimumDuration(2000)

    expect(nativeModule.setSessionReplayMinimumDuration).toHaveBeenCalledWith(2000)
  })

  it('resolves true once the native module applied it', async () => {
    nativeModule.setSessionReplayMinimumDuration = vi.fn(() => Promise.resolve())

    await expect(setSessionReplayMinimumDuration(5000)).resolves.toBe(true)
  })

  it('resolves false when the native build lacks the method', async () => {
    nativeModule.setSessionReplayMinimumDuration = undefined

    await expect(setSessionReplayMinimumDuration(5000)).resolves.toBe(false)
  })

  it('resolves false without throwing when the plugin is not linked', async () => {
    vi.resetModules()
    vi.doMock('react-native', () => ({
      NativeModules: {},
      NativeEventEmitter: class {},
      Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
    }))
    try {
      const unlinked = await import('../index')

      await expect(unlinked.setSessionReplayMinimumDuration(5000)).resolves.toBe(false)
    } finally {
      vi.doUnmock('react-native')
    }
  })
})
