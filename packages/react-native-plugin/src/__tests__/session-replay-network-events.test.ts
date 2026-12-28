export {}

const mock = vi.hoisted(() => ({
  nativeModule: null as Record<string, unknown> | null,
  listeners: new Map<string, Array<(payload: unknown) => void>>(),
}))

vi.mock('react-native', () => ({
  TurboModuleRegistry: {
    get: () => mock.nativeModule,
  },
  NativeEventEmitter: class {
    addListener(event: string, listener: (payload: unknown) => void) {
      const list = mock.listeners.get(event) ?? []
      list.push(listener)
      mock.listeners.set(event, list)
      return {
        remove: () => {
          const current = mock.listeners.get(event) ?? []
          mock.listeners.set(
            event,
            current.filter((item) => item !== listener)
          )
        },
      }
    }
  },
  Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
}))

const loadPlugin = async (nativeModule: typeof mock.nativeModule): Promise<typeof import('../index')> => {
  vi.resetModules()
  mock.nativeModule = nativeModule
  mock.listeners.clear()
  return import('../index')
}

describe('session replay network event bridge methods', () => {
  it('forwards captureNetworkEvent and getSessionReplayNetworkState when native implements them', async () => {
    const state = {
      replayActive: true,
      explicitlyStopped: false,
      optedOut: false,
      replayActivationGeneration: 1,
      stopGeneration: 0,
      lifecycleGeneration: 1,
      headersDisableGeneration: 2,
      bodyDisableGeneration: 3,
      remoteNetworkTimingEnabled: true,
      remoteRecordHeaders: true,
      remoteRecordBody: true,
    }
    const nativeModule = {
      captureNetworkEvent: vi.fn(async () => true),
      getSessionReplayNetworkState: vi.fn(async () => state),
    }
    const plugin = await loadPlugin(nativeModule)

    const captured = await plugin.captureNetworkEvent({ name: 'https://api.example.com/items' }, 1760000000000, {
      startMirrorState: 'active',
      startReplayActivationGeneration: 1,
      startStopGeneration: 0,
      startLifecycleGeneration: 1,
      startHeadersDisableGeneration: 2,
      startBodyDisableGeneration: 3,
    })
    expect(captured).toBe(true)
    expect(nativeModule.captureNetworkEvent).toHaveBeenCalledWith(
      { name: 'https://api.example.com/items' },
      1760000000000,
      {
        startMirrorState: 'active',
        startReplayActivationGeneration: 1,
        startStopGeneration: 0,
        startLifecycleGeneration: 1,
        startHeadersDisableGeneration: 2,
        startBodyDisableGeneration: 3,
      }
    )

    expect(await plugin.getSessionReplayNetworkState()).toEqual(state)
    expect(plugin.isReplayNetworkCaptureSupported()).toBe(true)
    expect(plugin.default.isReplayNetworkCaptureSupported()).toBe(true)
  })

  it('degrades safely on older native builds lacking the new methods or when unlinked', async () => {
    const olderPlugin = await loadPlugin({})
    expect(olderPlugin.isReplayNetworkCaptureSupported()).toBe(false)
    expect(olderPlugin.default.isReplayNetworkCaptureSupported()).toBe(false)
    expect(await olderPlugin.captureNetworkEvent({ name: 'https://api.example.com' }, 123)).toBe(false)
    expect(await olderPlugin.getSessionReplayNetworkState()).toBeNull()
    const unsubOld = olderPlugin.addSessionReplayNetworkStateListener(() => {})
    expect(() => unsubOld()).not.toThrow()

    const partialPluginOnlyCapture = await loadPlugin({
      captureNetworkEvent: vi.fn(async () => true),
    })
    expect(partialPluginOnlyCapture.isReplayNetworkCaptureSupported()).toBe(false)

    const partialPluginOnlyState = await loadPlugin({
      getSessionReplayNetworkState: vi.fn(async () => null),
    })
    expect(partialPluginOnlyState.isReplayNetworkCaptureSupported()).toBe(false)

    const unlinkedPlugin = await loadPlugin(null)
    expect(unlinkedPlugin.isReplayNetworkCaptureSupported()).toBe(false)
    expect(unlinkedPlugin.default.isReplayNetworkCaptureSupported()).toBe(false)
    expect(await unlinkedPlugin.captureNetworkEvent({ name: 'https://api.example.com' }, 123)).toBe(false)
    expect(await unlinkedPlugin.getSessionReplayNetworkState()).toBeNull()
    const unsubUnlinked = unlinkedPlugin.addSessionReplayNetworkStateListener(() => {})
    expect(() => unsubUnlinked()).not.toThrow()
  })

  it.each([
    [true, true],
    [false, false],
    [null, false],
  ])('turnOffNetworkRecording resolves native %p to %p', async (native, expected) => {
    const nativeModule = { turnOffNetworkRecording: vi.fn(async () => native) }
    const plugin = await loadPlugin(nativeModule)
    expect(await plugin.default.turnOffNetworkRecording('phc_test', 'https://us.i.posthog.com')).toBe(expected)
    expect(nativeModule.turnOffNetworkRecording.mock.calls).toEqual([['phc_test', 'https://us.i.posthog.com']])
  })

  it.each<[string, typeof mock.nativeModule]>([
    ['the native build lacks the method', {}],
    [
      'native rejects',
      {
        turnOffNetworkRecording: async () => {
          throw new Error('bridge')
        },
      },
    ],
    ['the plugin is not linked', null],
  ])('turnOffNetworkRecording resolves false when %s', async (_name, nativeModule) => {
    const plugin = await loadPlugin(nativeModule)
    expect(await plugin.turnOffNetworkRecording('phc_test', 'https://us.i.posthog.com')).toBe(false)
  })

  it('delivers PostHogSessionReplayNetworkStateChanged events and unsubscribes cleanly', async () => {
    const plugin = await loadPlugin({
      getSessionReplayNetworkState: vi.fn(async () => null),
    })

    const received: unknown[] = []
    const unsubscribe = plugin.addSessionReplayNetworkStateListener((s) => received.push(s))

    const listeners = mock.listeners.get('PostHogSessionReplayNetworkStateChanged') ?? []
    expect(listeners).toHaveLength(1)
    const pushedState = {
      replayActive: true,
      optedOut: true,
      stopGeneration: 0,
      headersDisableGeneration: 1,
      bodyDisableGeneration: 2,
    }
    listeners[0]?.(pushedState)
    expect(received).toEqual([pushedState])

    unsubscribe()
    expect(mock.listeners.get('PostHogSessionReplayNetworkStateChanged')).toHaveLength(0)
  })
})
