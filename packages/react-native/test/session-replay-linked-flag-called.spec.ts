import { PostHog, PostHogCustomStorage } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { Linking, AppState } from 'react-native'
import { wait, waitForExpect } from './test-utils'

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '3.0.0',
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => false),
    identify: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
    setOptOut: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    getSessionReplayDebugProperties: vi.fn(async () => ({})),
  },
}))

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

const replay = OptionalReactNativePlugin as unknown as { setup: vi.Mock; startRecording: vi.Mock }

const recordingEnabled = (): boolean =>
  replay.setup.mock.calls.some((call: any[]) => call[2]?.sessionReplay?.enabled === true) ||
  replay.startRecording.mock.calls.length > 0

describe('PostHog RN session replay v1 linked flag as called', () => {
  vi.useRealTimers()

  let posthog: PostHog
  let cache: any = {}
  let mockStorage: PostHogCustomStorage
  let currentFlags: Record<string, any> = {}
  let currentSessionRecording: any = {}
  let flagCalls: Record<string, any>[] = []

  beforeEach(() => {
    replay.setup.mockClear()
    replay.startRecording.mockClear()
    ;(OptionalReactNativePlugin.isEnabled as any).mockImplementation(async () => false)
    currentFlags = {}
    currentSessionRecording = {}
    flagCalls = []
    ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
      let res: any = { status: 'ok' }
      if (url.includes('flags')) {
        res = { featureFlags: currentFlags, sessionRecording: currentSessionRecording }
      }
      return { status: 200, json: () => Promise.resolve(res) }
    })
    cache = {}
    mockStorage = {
      getItem: async (key) => cache[key] || null,
      setItem: async (key, value) => {
        cache[key] = value
      },
    }
  })

  afterEach(async () => {
    await posthog.shutdown()
  })

  const start = async (options: Record<string, any> = {}): Promise<void> => {
    posthog = new PostHog('test-token', {
      customStorage: mockStorage,
      enableSessionReplay: true,
      flushInterval: 0,
      ...options,
    })
    posthog.on('capture', (message: any) => {
      if (message.event === '$feature_flag_called') {
        flagCalls.push(message.properties)
      }
    })
    await posthog.ready()
    await posthog.reloadFeatureFlagsAsync()
    await wait(100)
  }

  const callsFor = (key: string): Record<string, any>[] => flagCalls.filter((p) => p.$feature_flag === key)

  const linked = (linkedFlag: any): any => ({ linkedFlag, endpoint: '/s/' })

  it('does not start native for the next user when before_send resets during the linked flag report', async () => {
    const order: string[] = []
    let armed = false
    currentSessionRecording = linked('replay-flag')
    currentFlags = {}
    await start({
      before_send: (event: any) => {
        if (armed && event?.event === '$feature_flag_called' && event.properties?.$feature_flag === 'replay-flag') {
          armed = false
          order.push('action')
          currentFlags = {}
          posthog.reset()
        }
        return event
      },
    })
    replay.startRecording.mockImplementation(async () => {
      order.push('start')
    })
    armed = true
    currentFlags = { 'replay-flag': true }
    await posthog.reloadFeatureFlagsAsync()
    await wait(300)
    expect(order.slice(order.indexOf('action'))).toEqual(['action'])
  })

  it('sends no flag report after shutdown()', async () => {
    let reportedAfterShutdown = 0
    let shutDown = false
    currentSessionRecording = linked('replay-flag')
    currentFlags = {}
    await start({
      before_send: (event: any) => {
        if (shutDown && event?.event === '$feature_flag_called') {
          reportedAfterShutdown++
        }
        return event
      },
    })
    currentFlags = { 'replay-flag': true }
    await posthog.reloadFeatureFlagsAsync()
    const shutdown = posthog.shutdown()
    shutDown = true
    await shutdown
    await wait(300)
    expect(reportedAfterShutdown).toBe(0)
  })

  it('reports an enabled linked flag once and records', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { 'replay-flag': true }
    await start()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe(true)
    expect(recordingEnabled()).toBe(true)
  })

  it('reports a disabled linked flag once and does not record', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { 'replay-flag': false }
    await start()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe(false)
    expect(recordingEnabled()).toBe(false)
  })

  it('records but sends no report with sendFeatureFlagEvent off', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { 'replay-flag': true }
    await start({ sendFeatureFlagEvent: false })

    await waitForExpect(2000, () => expect(recordingEnabled()).toBe(true))
    expect(callsFor('replay-flag')).toHaveLength(0)
  })

  it('reports a variant linked flag with its value and does not record on another variant', async () => {
    currentSessionRecording = linked({ flag: 'replay-flag', variant: 'test' })
    currentFlags = { 'replay-flag': 'control' }
    await start()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe('control')
    expect(recordingEnabled()).toBe(false)
  })

  it('sends nothing for a linked flag with no value', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { other: true }
    await start()

    expect(flagCalls).toHaveLength(0)
  })

  it('reports again when the value changes across a flags load', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { 'replay-flag': false }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))

    await posthog.reloadFeatureFlagsAsync()
    await wait(100)
    expect(callsFor('replay-flag')).toHaveLength(1)

    currentFlags = { 'replay-flag': true }
    await posthog.reloadFeatureFlagsAsync()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(2))
    expect(callsFor('replay-flag')[1].$feature_flag_response).toBe(true)
  })

  it('lets its own report open a $feature_flag_called event trigger', async () => {
    currentSessionRecording = { ...linked('replay-flag'), eventTriggers: ['$feature_flag_called'] }
    currentFlags = { 'replay-flag': true }
    await start()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    await waitForExpect(2000, () => expect(recordingEnabled()).toBe(true))
  })

  it('sends nothing while replay is off locally', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { 'replay-flag': true }
    await start({ enableSessionReplay: false })
    await wait(200)

    expect(callsFor('replay-flag')).toHaveLength(0)
  })

  it('sends no further report after stopSessionRecording()', async () => {
    currentSessionRecording = linked('replay-flag')
    currentFlags = { 'replay-flag': 'control' }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    await posthog.stopSessionRecording()
    currentFlags = { 'replay-flag': 'test' }
    await posthog.reloadFeatureFlagsAsync()
    await wait(300)

    expect(callsFor('replay-flag')).toHaveLength(1)
  })

  it('keeps the replay decision when the linked flag report throws', async () => {
    currentSessionRecording = linked('constructor')
    currentFlags = { constructor: true }
    posthog = new PostHog('test-token', { customStorage: mockStorage, enableSessionReplay: true, flushInterval: 0 })
    const warn = vi.spyOn((posthog as any)._logger, 'warn')
    await posthog.ready()
    await posthog.reloadFeatureFlagsAsync()

    await waitForExpect(2000, () => expect(recordingEnabled()).toBe(true))
    await waitForExpect(2000, () =>
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Failed to report the flag call for constructor'))
    )
  })
})
