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

const v2Config = (triggerGroups: any[]): any => ({ version: 2, triggerGroups, endpoint: '/s/' })

const flagGroup = (id: string, flag: string): any => ({
  id,
  name: id,
  sampleRate: 1,
  conditions: { matchType: 'any', flag: { flag, variant: null } },
})

describe('PostHog RN session replay flags are not reported as called', () => {
  vi.useRealTimers()

  let posthog: PostHog
  let cache: any = {}
  let mockStorage: PostHogCustomStorage
  let currentFlags: Record<string, any> = {}
  let currentSessionRecording: any = {}
  let flagEvents: { event: string; properties: Record<string, any> }[] = []

  beforeEach(() => {
    replay.setup.mockClear()
    replay.startRecording.mockClear()
    ;(OptionalReactNativePlugin.isEnabled as any).mockImplementation(async () => false)
    currentFlags = {}
    currentSessionRecording = {}
    flagEvents = []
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

  const start = async (): Promise<void> => {
    posthog = new PostHog('test-token', {
      customStorage: mockStorage,
      enableSessionReplay: true,
      sendFeatureFlagEvent: true,
      flushInterval: 0,
    })
    posthog.on('capture', (message: any) => {
      if (message.event === '$feature_flag_called' || message.event === '$experiment_exposure') {
        flagEvents.push({ event: message.event, properties: message.properties })
      }
    })
    await posthog.ready()
    await posthog.reloadFeatureFlagsAsync()
    await wait(200)
  }

  const expectAppReadReportedOnce = async (key: string, value: unknown): Promise<void> => {
    expect(posthog.getFeatureFlag(key)).toEqual(value)
    await waitForExpect(2000, () => expect(flagEvents).toHaveLength(1))
    expect(flagEvents[0].event).toBe('$feature_flag_called')
    expect(flagEvents[0].properties.$feature_flag).toBe(key)
    expect(flagEvents[0].properties.$feature_flag_response).toEqual(value)
  }

  describe('v1 linkedFlag', () => {
    let evaluations: { value: unknown; active: boolean }[] = []
    let evaluate: { mockRestore: () => void }

    beforeEach(() => {
      evaluations = []
      const original = (PostHog.prototype as any)._isSessionReplayLinkedFlagActive
      evaluate = vi.spyOn(PostHog.prototype as any, '_isSessionReplayLinkedFlagActive').mockImplementation(function (
        this: any,
        ...args: any[]
      ) {
        const active = original.apply(this, args)
        evaluations.push({ value: this.getKnownFeatureFlags()?.['replay-flag'], active })
        return active
      })
    })

    afterEach(() => {
      evaluate.mockRestore()
    })

    it.each([
      ['an enabled flag', 'replay-flag', true, true],
      ['a disabled flag', 'replay-flag', false, false],
      ['a matching variant', { flag: 'replay-flag', variant: 'test' }, 'test', true],
      ['another variant', { flag: 'replay-flag', variant: 'test' }, 'control', false],
    ])('sends nothing for %s and keeps the replay decision', async (_name, linkedFlag, value, records) => {
      currentSessionRecording = { linkedFlag, endpoint: '/s/' }
      currentFlags = { 'replay-flag': value }
      await start()

      // A false row holds before replay reads the flag, so wait for the read itself.
      await waitForExpect(2000, () => expect(evaluations).toContainEqual({ value, active: records }))
      expect(recordingEnabled()).toBe(records)
      await posthog.reloadFeatureFlagsAsync()
      await wait(200)
      expect(flagEvents).toEqual([])

      await expectAppReadReportedOnce('replay-flag', value)
    })
  })

  describe('v2 trigger groups', () => {
    it('sends nothing for groups on two flags and keeps the replay decision', async () => {
      currentSessionRecording = v2Config([flagGroup('g1', 'replay-flag'), flagGroup('g2', 'other-flag')])
      currentFlags = { 'replay-flag': true, 'other-flag': false }
      await start()

      await waitForExpect(2000, () => {
        expect((posthog as any).sessionProps.$sdk_debug_replay_matched_recording_trigger_groups).toEqual([
          { id: 'g1', name: 'g1', matched: true, sampled: true },
        ])
        expect(recordingEnabled()).toBe(true)
      })
      await posthog.reloadFeatureFlagsAsync()
      await wait(200)
      expect(flagEvents).toEqual([])

      await expectAppReadReportedOnce('replay-flag', true)
    })
  })
})
