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

const v2Config = (triggerGroups: any[], extra: Record<string, any> = {}): any => ({
  version: 2,
  triggerGroups,
  endpoint: '/s/',
  ...extra,
})

const flagGroup = (id: string, flag: any): any => ({
  id,
  name: id,
  sampleRate: 1,
  conditions: { matchType: 'any', flag },
})

describe('PostHog RN session replay trigger group flags as called', () => {
  vi.useRealTimers()

  let posthog: PostHog
  let cache: any = {}
  let mockStorage: PostHogCustomStorage
  let currentFlags: Record<string, any> = {}
  let currentSessionRecording: any = {}
  let flagCalls: Record<string, any>[] = []

  beforeEach(() => {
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

  // The groups registered their debug properties, so an absent event is not just an evaluation that never ran.
  const waitForGroupsEvaluated = async (): Promise<void> => {
    await waitForExpect(2000, () =>
      expect((posthog as any).sessionProps.$sdk_debug_replay_trigger_groups_count).toBeGreaterThan(0)
    )
  }

  it('reports a flag that several groups name once', async () => {
    currentSessionRecording = v2Config([
      flagGroup('g1', { flag: 'replay-flag', variant: null }),
      flagGroup('g2', { flag: 'replay-flag', variant: 'beta' }),
    ])
    currentFlags = { 'replay-flag': 'beta' }
    await start()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe('beta')
  })

  it('reports the distinct flag keys of all groups', async () => {
    currentSessionRecording = v2Config([
      flagGroup('g1', { flag: 'flag-a', variant: null }),
      flagGroup('g2', { flag: 'flag-b', variant: null }),
    ])
    currentFlags = { 'flag-a': true, 'flag-b': 'control' }
    await start()

    await waitForExpect(2000, () => {
      expect(callsFor('flag-a')).toHaveLength(1)
      expect(callsFor('flag-b')).toHaveLength(1)
    })
    expect(callsFor('flag-a')[0].$feature_flag_response).toBe(true)
    expect(callsFor('flag-b')[0].$feature_flag_response).toBe('control')
  })

  it('reports the group flags on an explicit start while replay is off', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': true }
    await start({ enableSessionReplay: false })
    expect(callsFor('replay-flag')).toHaveLength(0)

    await posthog.startSessionRecording()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe(true)
  })

  it('reports a false flag', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': false }
    await start()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe(false)
  })

  it('reports again only when the value changes across flag loads', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': true }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))

    await posthog.reloadFeatureFlagsAsync()
    await wait(100)
    expect(callsFor('replay-flag')).toHaveLength(1)

    currentFlags = { 'replay-flag': false }
    await posthog.reloadFeatureFlagsAsync()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(2))
    expect(callsFor('replay-flag')[1].$feature_flag_response).toBe(false)
  })

  it('lets its own report match a group event leg on $feature_flag_called', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'g1',
        sampleRate: 1,
        conditions: {
          matchType: 'all',
          events: [{ name: '$feature_flag_called' }],
          flag: { flag: 'replay-flag', variant: null },
        },
      },
    ])
    currentFlags = { 'replay-flag': true }
    await start()

    await waitForExpect(2000, () =>
      expect((posthog as any).sessionProps.$sdk_debug_replay_matched_recording_trigger_groups).toEqual([
        { id: 'g1', name: 'g1', matched: true, sampled: true },
      ])
    )
    expect(callsFor('replay-flag')).toHaveLength(1)
  })

  it('reports a variant leg with its boolean value', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: 'test' })])
    currentFlags = { 'replay-flag': true }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    expect(callsFor('replay-flag')[0].$feature_flag_response).toBe(true)
  })

  it('lets its own report of a false flag match a same-group event leg', async () => {
    ;(OptionalReactNativePlugin.isEnabled as any).mockImplementation(async () => true)
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'g1',
        sampleRate: 1,
        conditions: {
          matchType: 'any',
          events: [{ name: '$feature_flag_called' }],
          flag: { flag: 'replay-flag', variant: null },
        },
      },
    ])
    currentFlags = { 'replay-flag': false }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    await waitForExpect(2000, () =>
      expect((posthog as any).sessionProps.$sdk_debug_replay_matched_recording_trigger_groups).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'g1', matched: true })])
      )
    )
  })

  it('returns the replay decision when a group flag report throws', async () => {
    ;(OptionalReactNativePlugin.isEnabled as any).mockImplementation(async () => true)
    currentSessionRecording = v2Config([
      flagGroup('g1', { flag: 'constructor', variant: null }),
      flagGroup('g2', { flag: 'other-flag', variant: null }),
    ])
    currentFlags = { constructor: true, 'other-flag': true }
    await start({ enableSessionReplay: false })

    await expect(posthog.startSessionRecording()).resolves.not.toThrow()

    expect((posthog as any)._sessionReplayStartedByApp).toBe(true)
    await waitForExpect(2000, () => expect(callsFor('other-flag')).toHaveLength(1))
  })

  it('sends no further group flag report after stopSessionRecording()', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': 'control' }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    await posthog.stopSessionRecording()
    currentFlags = { 'replay-flag': 'test' }
    await posthog.reloadFeatureFlagsAsync()
    await wait(300)
    expect(callsFor('replay-flag')).toHaveLength(1)
  })

  it('reports the changed value again after stopSessionRecording() then startSessionRecording()', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': 'control' }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    await posthog.stopSessionRecording()
    currentFlags = { 'replay-flag': 'test' }
    await posthog.reloadFeatureFlagsAsync()
    await wait(300)
    expect(callsFor('replay-flag')).toHaveLength(1)

    await posthog.startSessionRecording()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(2))
    expect(callsFor('replay-flag')[1].$feature_flag_response).toBe('test')
  })

  it('sends nothing for a group flag with no value', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { other: true }
    await start()
    await waitForGroupsEvaluated()

    expect(callsFor('replay-flag')).toHaveLength(0)
  })

  it('sends nothing for a group with an unparseable flag leg', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { variant: 'beta' })])
    currentFlags = { 'replay-flag': true }
    await start()
    await waitForGroupsEvaluated()

    expect(flagCalls).toHaveLength(0)
  })

  it('does not report the v1 linkedFlag under trigger groups', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'group-flag', variant: null })], {
      linkedFlag: 'linked-flag',
    })
    currentFlags = { 'group-flag': true, 'linked-flag': true }
    await start()

    await waitForExpect(2000, () => expect(callsFor('group-flag')).toHaveLength(1))
    expect(callsFor('linked-flag')).toHaveLength(0)
  })

  it('sends nothing with sendFeatureFlagEvent off', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': true }
    await start({ sendFeatureFlagEvent: false })
    await waitForGroupsEvaluated()

    expect(flagCalls).toHaveLength(0)
  })

  it('reports a group flag read while opted out once after opt-in', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': true }
    await start({ defaultOptIn: false })
    await waitForGroupsEvaluated()
    expect(callsFor('replay-flag')).toHaveLength(0)

    posthog.optIn()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))
    await wait(200)
    expect(callsFor('replay-flag')).toHaveLength(1)
  })

  it('resolves optIn() and evaluates replay again with a group flag named like an object property', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'constructor', variant: null })])
    currentFlags = { constructor: true }
    await start()
    await posthog.optOut()
    await posthog.reloadFeatureFlagsAsync()
    await waitForGroupsEvaluated()
    const evaluate = vi.spyOn(posthog as any, '_evaluateAndStartSessionReplay')

    await expect(posthog.optIn()).resolves.toBeUndefined()

    await waitForExpect(2000, () => expect(evaluate).toHaveBeenCalled())
  })

  it('does not send at opt-in a group flag that the config dropped while opted out', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': true }
    await start({ defaultOptIn: false })
    await waitForGroupsEvaluated()
    currentSessionRecording = v2Config([flagGroup('g2', { flag: 'other-flag', variant: null })])
    currentFlags = { 'replay-flag': true, 'other-flag': true }
    await posthog.reloadFeatureFlagsAsync()
    await wait(100)

    await posthog.optIn()

    await waitForExpect(2000, () => expect(callsFor('other-flag')).toHaveLength(1))
    await wait(200)
    expect(callsFor('replay-flag')).toHaveLength(0)
  })

  it('reports a changed group flag on a flags load while the app records with replay off', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': 'control' }
    ;(OptionalReactNativePlugin.isEnabled as any).mockImplementation(async () => true)
    await start({ enableSessionReplay: false })
    await posthog.startSessionRecording()
    expect((posthog as any)._sessionReplayStartedByApp).toBe(true)
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))

    currentFlags = { 'replay-flag': 'test' }
    await posthog.reloadFeatureFlagsAsync()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(2))
    expect(callsFor('replay-flag')[1].$feature_flag_response).toBe('test')
  })

  it('reports the group flag again for the next user after reset', async () => {
    currentSessionRecording = v2Config([flagGroup('g1', { flag: 'replay-flag', variant: null })])
    currentFlags = { 'replay-flag': true }
    await start()
    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(1))

    posthog.reset()
    await posthog.reloadFeatureFlagsAsync()

    await waitForExpect(2000, () => expect(callsFor('replay-flag')).toHaveLength(2))
    expect(callsFor('replay-flag')[1].$feature_flag_response).toBe(true)
  })
})
