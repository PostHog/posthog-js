/* oxlint-disable compat/compat */
const mock = vi.hoisted(() => ({
  nativeModule: {} as { isNativeSetUp?: () => Promise<unknown> },
}))

vi.mock('react-native', () => ({
  TurboModuleRegistry: { get: () => mock.nativeModule },
  NativeEventEmitter: class {},
  Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
}))

import PostHogReactNativePlugin from '../index'

const { nativeModule } = mock

describe('isNativeSetUp', () => {
  it.each([
    [true, true],
    [false, false],
    [null, false],
  ])('resolves native %p to %p', async (native, expected) => {
    nativeModule.isNativeSetUp = vi.fn(() => Promise.resolve(native))

    await expect(PostHogReactNativePlugin.isNativeSetUp()).resolves.toBe(expected)
  })

  it('resolves false when the native build lacks the method', async () => {
    nativeModule.isNativeSetUp = undefined

    await expect(PostHogReactNativePlugin.isNativeSetUp()).resolves.toBe(false)
  })
})
