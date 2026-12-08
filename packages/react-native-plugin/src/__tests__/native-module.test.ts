/* oxlint-disable compat/compat */
const mock = vi.hoisted(() => ({
  lookups: [] as string[],
  nativeModule: null as Record<string, unknown> | null,
}))

vi.mock('react-native', () => ({
  TurboModuleRegistry: {
    get: (name: string) => {
      mock.lookups.push(name)
      return mock.nativeModule
    },
  },
  NativeEventEmitter: class {},
  Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
}))

const loadPlugin = async (nativeModule: typeof mock.nativeModule): Promise<typeof import('../index')> => {
  vi.resetModules()
  mock.lookups.length = 0
  mock.nativeModule = nativeModule
  return import('../index')
}

describe('native module', () => {
  it('looks up the module by the name native registers', async () => {
    await loadPlugin({})

    expect(mock.lookups).toEqual(['PosthogReactNativePlugin'])
  })

  it('throws the linking error when the module is not linked', async () => {
    const plugin = await loadPlugin(null)

    expect(() => plugin.setup('sid-1', {})).toThrow("doesn't seem to be linked")
  })

  it.each([
    ['setup', ['sid-1', { projectToken: 'phc_test' }, null], ['sid-1', { projectToken: 'phc_test' }, {}]],
    ['setAppLanguage', [undefined], [null]],
    ['registerPushNotificationToken', ['tok-1', undefined], ['tok-1', null]],
  ] as const)('%s passes a missing optional argument as a value native accepts', async (method, args, expected) => {
    const nativeModule = { [method]: vi.fn(() => Promise.resolve()) }
    const plugin = await loadPlugin(nativeModule)

    await (plugin[method] as (...a: unknown[]) => Promise<void>)(...args)

    expect(nativeModule[method]).toHaveBeenCalledWith(...expected)
  })
})
