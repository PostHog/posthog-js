import { PostHog, PostHogCustomStorage, PostHogPersistedProperty } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { Linking, AppState } from 'react-native'
import { waitForExpect, wait, waitForNativeChain, waitForNativePluginEvaluation } from './test-utils'
import * as uuidModule from '../../core/src/vendor/uuidv7'
import { sampleOnTriggerProperty } from '../src/session-replay/triggerGroups'

// Mock the native plugin bridge so we can assert which native calls happen.
vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '3.0.0',
  OptionalReactNativePlugin: {
    setup: vi.fn(async () => {}),
    setOptOut: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    getSessionReplayDebugProperties: vi.fn(async () => ({})),
    setSessionReplayMinimumDuration: vi.fn(async () => true),
    startSession: vi.fn(async () => {}),
    endSession: vi.fn(async () => {}),
    isEnabled: vi.fn(async () => false),
    identify: vi.fn(async () => {}),
    startRecording: vi.fn(async () => {}),
    stopRecording: vi.fn(async () => {}),
  },
}))

const replay = OptionalReactNativePlugin as unknown as {
  setup: vi.Mock
  setOptOut: vi.Mock
  setSessionReplayMinimumDuration: vi.Mock
  startSession: vi.Mock
  endSession: vi.Mock
  isEnabled: vi.Mock
  identify: vi.Mock
  startRecording: vi.Mock
  stopRecording: vi.Mock
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

const v2Config = (triggerGroups: any[]): any => ({
  version: 2,
  triggerGroups,
  endpoint: '/s/',
})

describe('PostHog RN session replay v2 trigger groups', () => {
  vi.useRealTimers()

  let posthog: PostHog
  let cache: any = {}
  let mockStorage: PostHogCustomStorage

  // Controls what the mocked /flags response returns.
  let currentFlags: Record<string, any> = {}
  let currentSessionRecording: any = {}

  // Called each time native is asked to bring the recorder up for the first time on a native
  // instance: setup() with replay on, or the first startRecording() after setup() with replay off
  // (how a v2 config starts). Later startRecording() calls are resumes. Making it throw fails that start.
  const nativeStart = vi.fn(async () => {})
  // Every startRecording() that is not such a first start.
  const nativeResume = vi.fn(async (_resumeCurrent: boolean) => {})
  let nativeStartedSinceSetup = false

  beforeEach(() => {
    nativeStart.mockReset()
    nativeStart.mockImplementation(async () => {})
    nativeStartedSinceSetup = false
    replay.setup.mockClear()
    replay.setup.mockImplementation(async (_sessionId: string, _sdkOptions: any, pluginConfig: any) => {
      nativeStartedSinceSetup = false
      if (pluginConfig.sessionReplay.enabled) {
        await nativeStart()
        nativeStartedSinceSetup = true
      }
    })
    replay.setOptOut.mockClear()
    replay.setSessionReplayMinimumDuration.mockClear()
    replay.setSessionReplayMinimumDuration.mockImplementation(async () => true)
    replay.startSession.mockClear()
    replay.endSession.mockClear()
    replay.startRecording.mockClear()
    nativeResume.mockClear()
    replay.stopRecording.mockClear()
    replay.identify.mockClear()
    replay.isEnabled.mockClear()
    replay.isEnabled.mockImplementation(async () => false)
    nativeResume.mockReset()
    nativeResume.mockImplementation(async () => {})
    replay.startRecording.mockImplementation(async (resumeCurrent: boolean) => {
      if (!nativeStartedSinceSetup) {
        await nativeStart()
        nativeStartedSinceSetup = true
      } else {
        await nativeResume(resumeCurrent)
      }
    })

    currentFlags = {}
    currentSessionRecording = {}
    ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
      let res: any = { status: 'ok' }
      if (url.includes('flags')) {
        res = {
          featureFlags: currentFlags,
          sessionRecording: currentSessionRecording,
        }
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

  const newPostHog = (options: Record<string, any> = {}): PostHog =>
    new PostHog('test-token', {
      customStorage: mockStorage,
      enableSessionReplay: true,
      flushInterval: 0,
      ...options,
    })

  // First launch caches the recording config (incl. triggerGroups) so the *next* launch
  // evaluates the v2 gate at bootstrap, mirroring the warm-start pattern of the v1 spec.
  const warmup = async (): Promise<void> => {
    const w = newPostHog()
    await w.ready()
    await w.reloadFeatureFlagsAsync()
    await wait(50)
    await w.shutdown()
    nativeStart.mockClear()
    replay.startRecording.mockClear()
    nativeResume.mockClear()
    replay.stopRecording.mockClear()
  }

  it('does not start recording until an event condition matches, honoring property filters', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'Big purchases',
        sampleRate: 1,
        conditions: {
          matchType: 'any',
          events: [{ name: 'purchase', properties: [{ key: 'amount', operator: 'gt', value: 100 }] }],
        },
      },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()

    // Matching name, non-matching properties.
    posthog.capture('purchase', { amount: 50 })
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()

    // Matching name and properties activates the group and starts recording.
    posthog.capture('purchase', { amount: 500 })
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
  })

  it('does not start recording when a $snapshot capture matches a group event leg', async () => {
    currentSessionRecording = v2Config([
      { id: 'g1', name: 'Snap', sampleRate: 1, conditions: { matchType: 'all', events: [{ name: '$snapshot' }] } },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()

    posthog.capture('$snapshot')
    await wait(100)
    expect(nativeStart).not.toHaveBeenCalled()
    expect(nativeResume).not.toHaveBeenCalled()
  })

  it('records immediately for empty conditions when the group samples in, and never at rate 0', async () => {
    currentSessionRecording = v2Config([
      { id: 'g1', name: 'Everyone', sampleRate: 1, conditions: { matchType: 'all' } },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    await posthog.shutdown()

    // A zero sample rate excludes every session id deterministically.
    currentSessionRecording = v2Config([{ id: 'g1', name: 'No one', sampleRate: 0, conditions: { matchType: 'all' } }])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(100)
    expect(nativeStart).not.toHaveBeenCalled()
    expect(nativeResume).not.toHaveBeenCalled()
  })

  it('activates a screen (url) condition on a matching $screen_name', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'Checkout screens',
        sampleRate: 1,
        conditions: { matchType: 'any', urls: [{ url: '^checkout', matching: 'regex' }] },
      },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()

    await posthog.screen('Home')
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()

    await posthog.screen('checkout-step-2')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
  })

  it('activates a flag condition once the flag turns on', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'Flagged users',
        sampleRate: 1,
        conditions: { matchType: 'any', flag: { flag: 'replay-flag', variant: 'beta' } },
      },
    ])
    currentFlags = { 'replay-flag': 'alpha' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()

    currentFlags = { 'replay-flag': 'beta' }
    await posthog.reloadFeatureFlagsAsync()
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
  })

  it('registers the v2 debug session properties', async () => {
    currentSessionRecording = v2Config([
      { id: 'g1', name: 'Everyone', sampleRate: 1, conditions: { matchType: 'all' } },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))

    const sessionProps = (posthog as any).sessionProps
    expect(sessionProps.$sdk_debug_replay_remote_trigger_matching_config).toBe('v2_trigger_groups')
    expect(sessionProps.$sdk_debug_replay_trigger_groups_count).toBe(1)
    expect(sessionProps.$sdk_debug_replay_matched_recording_trigger_groups).toEqual([
      { id: 'g1', name: 'Everyone', matched: true, sampled: true },
    ])
  })

  it('starts recording for a new SDK session when a matching event carries its own $session_id after expiry', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'Purchases',
        sampleRate: 1,
        conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
      },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    const expiredSessionId = posthog.getSessionId()
    posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 2 * 60 * 60 * 1000)

    posthog.capture('purchase', { $session_id: 'caller-session' })

    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).not.toBe(expiredSessionId)
  })

  it('leaves an expired SDK session alone when a non-matching event carries its own $session_id', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'Purchases',
        sampleRate: 1,
        conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
      },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    const expiredSessionId = posthog.getSessionId()
    const lastTimestamp = Date.now() - 2 * 60 * 60 * 1000
    posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, lastTimestamp)

    posthog.capture('browse', { $session_id: 'caller-session' })
    await wait(50)

    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)).toBe(expiredSessionId)
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp)).toBe(lastTimestamp)
    expect(nativeStart).not.toHaveBeenCalled()
  })

  it('re-arms on session rotation: recording stops and needs a fresh matching event', async () => {
    currentSessionRecording = v2Config([
      {
        id: 'g1',
        name: 'Purchases',
        sampleRate: 1,
        conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
      },
    ])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    replay.isEnabled.mockImplementation(async () => true)

    posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 31 * 60 * 1000)
    posthog.getSessionId()
    await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))

    // A fresh matching event in the new session re-activates recording (resume, not re-init).
    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalledTimes(1))
    expect(nativeStart).toHaveBeenCalledTimes(1)
  })

  describe('a new session on a screen that matches a group', () => {
    const checkoutGroup = {
      id: 'g1',
      name: 'Checkout screens',
      sampleRate: 1,
      conditions: { matchType: 'any', urls: [{ url: '^checkout', matching: 'regex' }] },
    }
    const activation = (): any =>
      posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation)
    const expireSession = (): void => {
      posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 31 * 60 * 1000)
    }

    it('keeps recording after a rotation, without a new $screen event', async () => {
      currentSessionRecording = v2Config([checkoutGroup])
      await warmup()

      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
      replay.isEnabled.mockImplementation(async () => true)
      const firstSessionId = posthog.getSessionId()

      expireSession()
      const newSessionId = posthog.getSessionId()
      expect(newSessionId).not.toEqual(firstSessionId)
      await waitForNativePluginEvaluation(posthog)
      await wait(50)

      expect(activation()).toEqual({ sessionId: newSessionId, eventGroupIds: [], screenGroupIds: ['g1'] })
      expect(replay.stopRecording).not.toHaveBeenCalled()
    })

    it('starts recording when the first event of the new session is not a $screen event', async () => {
      currentSessionRecording = v2Config([
        { ...checkoutGroup, conditions: { ...checkoutGroup.conditions, matchType: 'all', flag: 'replay-flag' } },
      ])
      currentFlags = { 'replay-flag': false }
      await warmup()

      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await wait(50)
      expect(nativeStart).not.toHaveBeenCalled()

      expireSession()
      posthog.capture('other')
      await wait(50)
      expect(activation()).toEqual({ sessionId: posthog.getSessionId(), eventGroupIds: [], screenGroupIds: ['g1'] })

      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    })

    it('forgets the screen on opt-out, so opt-in waits for the next $screen event', async () => {
      currentSessionRecording = v2Config([checkoutGroup])
      await warmup()

      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
      replay.isEnabled.mockImplementation(async () => true)
      const firstSessionId = posthog.getSessionId()

      await posthog.optOut()
      await posthog.screen('Home')
      await posthog.optIn()
      await waitForNativePluginEvaluation(posthog)
      await wait(50)
      expect(posthog.getSessionId()).not.toEqual(firstSessionId)
      expect(activation()?.sessionId).toEqual(firstSessionId)

      await posthog.screen('checkout-step-2')
      await waitForExpect(2000, () =>
        expect(activation()).toEqual({ sessionId: posthog.getSessionId(), eventGroupIds: [], screenGroupIds: ['g1'] })
      )
    })

    it('re-arms after a rotation on a screen the app has left', async () => {
      currentSessionRecording = v2Config([checkoutGroup])
      await warmup()

      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
      replay.isEnabled.mockImplementation(async () => true)
      await posthog.screen('Home')

      expireSession()
      posthog.getSessionId()
      await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))
    })

    it('activates the group for the session reset() starts', async () => {
      currentSessionRecording = v2Config([checkoutGroup])
      await warmup()

      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
      const firstSessionId = posthog.getSessionId()

      posthog.reset()
      await waitForExpect(2000, () => expect(activation()?.screenGroupIds).toEqual(['g1']))
      expect(activation().sessionId).toEqual(posthog.getSessionId())
      expect(activation().sessionId).not.toEqual(firstSessionId)
    })

    it('starts a new-session startSessionRecording() on the screen seen while replay was off', async () => {
      currentSessionRecording = v2Config([checkoutGroup])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.screen('checkout-step-2')
      await wait(50)
      expect(nativeResume).not.toHaveBeenCalled()

      await posthog.startSessionRecording(false)
      expect(nativeResume).toHaveBeenCalledTimes(1)
      expect(activation()).toEqual({ sessionId: posthog.getSessionId(), eventGroupIds: [], screenGroupIds: ['g1'] })
    })
  })

  const purchaseGroup = {
    id: 'g1',
    name: 'Purchases',
    sampleRate: 1,
    conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
  }

  describe('a trigger groups load on a screen that matches a group', () => {
    const checkoutGroup = (properties: any[] = []): any => ({
      id: 'g2',
      name: 'Checkout screens',
      sampleRate: 1,
      conditions: { matchType: 'any', urls: [{ url: '^checkout', matching: 'regex' }], properties },
    })
    const activation = (): any =>
      posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation)
    const loadConfig = async (sessionRecording: any): Promise<void> => {
      currentSessionRecording = sessionRecording
      await posthog.reloadFeatureFlagsAsync()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
    }

    it('records for a $screen event captured before the first v2 config, with no new event', async () => {
      currentSessionRecording = v2Config([checkoutGroup()])
      const respond = (globalThis as any).window.fetch
      let deliverConfig = (): void => {}
      const configHeld = new Promise<void>((resolve) => (deliverConfig = resolve))
      ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
        await configHeld
        return respond(url)
      })

      posthog = newPostHog()
      await posthog.ready()
      await posthog.screen('checkout-step-2')
      await wait(50)
      expect((posthog as any)._sessionReplayTriggerGroups).toBeNull()
      expect(nativeStart).not.toHaveBeenCalled()

      deliverConfig()
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
      expect(activation()).toEqual({ sessionId: posthog.getSessionId(), eventGroupIds: [], screenGroupIds: ['g2'] })
    })

    it('activates a matching group a reload adds, and keeps it over a later reload', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()
      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await wait(50)
      expect(activation()).toBeFalsy()

      await loadConfig(v2Config([purchaseGroup, checkoutGroup()]))
      expect(activation()?.screenGroupIds).toEqual(['g2'])
      expect(nativeStart).toHaveBeenCalledTimes(1)
      replay.isEnabled.mockImplementation(async () => true)

      await posthog.screen('Home')
      await loadConfig(v2Config([purchaseGroup, checkoutGroup()]))
      expect(activation()?.screenGroupIds).toEqual(['g2'])
      expect(replay.stopRecording).not.toHaveBeenCalled()
    })

    it('leaves the group pending on a screen that does not match', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()
      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('Home')

      await loadConfig(v2Config([purchaseGroup, checkoutGroup()]))
      expect(activation()).toBeFalsy()
      expect(nativeStart).not.toHaveBeenCalled()
    })

    it('activates nothing while the app has stopped replay, until the next start', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()
      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.screen('checkout-step-2')
      await posthog.stopSessionRecording()

      await loadConfig(v2Config([purchaseGroup, checkoutGroup()]))
      expect(activation()).toBeFalsy()
      expect(nativeStart).not.toHaveBeenCalled()

      await posthog.startSessionRecording()
      expect(activation()?.screenGroupIds).toEqual(['g2'])
      expect(nativeStart).toHaveBeenCalledTimes(1)
    })

    it('does not check on a flags reload that carries no replay config', async () => {
      currentSessionRecording = v2Config([
        checkoutGroup([{ key: 'plan', type: 'person', operator: 'exact', value: 'pro' }]),
      ])
      await warmup()
      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      await posthog.screen('checkout-step-2')
      await wait(50)
      expect(activation()).toBeFalsy()

      posthog.setPersistedProperty(PostHogPersistedProperty.PersonProperties, { plan: 'pro' })
      await loadConfig(undefined)
      expect(activation()).toBeFalsy()

      await loadConfig(v2Config([checkoutGroup([{ key: 'plan', type: 'person', operator: 'exact', value: 'pro' }])]))
      expect(activation()?.screenGroupIds).toEqual(['g2'])
    })
  })

  it('retries the native start on a later matching event when the first start failed', async () => {
    currentSessionRecording = v2Config([purchaseGroup])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    nativeStart.mockImplementationOnce(async () => {
      throw new Error('native start failed')
    })

    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))

    // The group is already activated, but the next match still re-kicks the failed start.
    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(2))
  })

  it('does not re-evaluate replay on every match while a group is sampled out', async () => {
    currentSessionRecording = v2Config([{ ...purchaseGroup, sampleRate: 0 }])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    const evaluate = vi.spyOn(posthog as any, '_evaluateAndStartSessionReplay')

    posthog.capture('purchase')
    posthog.capture('purchase')
    posthog.capture('purchase')
    await wait(50)

    // only the activating match re-evaluates; later ones can't change a sampled-out decision
    expect(evaluate).toHaveBeenCalledTimes(1)
    expect(nativeStart).not.toHaveBeenCalled()
  })

  it('keeps the activated groups when the session survives an app restart', async () => {
    currentSessionRecording = v2Config([purchaseGroup])
    await warmup()

    posthog = newPostHog({ enablePersistSessionIdAcrossRestart: true })
    await posthog.ready()
    await wait(50)
    const sessionId = posthog.getSessionId()

    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    await posthog.shutdown()
    nativeStart.mockClear()

    posthog = newPostHog({ enablePersistSessionIdAcrossRestart: true })
    await posthog.ready()
    expect(posthog.getSessionId()).toBe(sessionId)
    // No new purchase: the restored activation starts recording on its own.
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
  })

  it('reset() clears the in-memory trigger groups activation even when the session id is kept', async () => {
    currentSessionRecording = v2Config([purchaseGroup])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))

    // Identity change keeping the session id: the persisted activation is wiped, so the
    // in-memory evaluator must drop its copy too or the next user stays activated.
    const stopsBeforeReset = replay.stopRecording.mock.calls.length
    posthog.reset([
      PostHogPersistedProperty.SessionId,
      PostHogPersistedProperty.SessionLastTimestamp,
      PostHogPersistedProperty.SessionStartTimestamp,
    ])
    const sessionId = posthog.getSessionId()

    const evaluator = (posthog as any)._triggerGroupsEvaluator
    expect(evaluator.getActivation()).toBeNull()
    expect(evaluator.evaluate(sessionId, posthog.getKnownFeatureFlags()).shouldRecord).toBe(false)
    // The flags reload reset() triggers re-evaluates the gate and stops the recorder.
    await waitForExpect(2000, () => expect(replay.stopRecording.mock.calls.length).toBeGreaterThan(stopsBeforeReset))
  })

  it('pins the persisted activation key (renaming it would orphan activation across app upgrades)', () => {
    expect(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation).toBe(
      'session_replay_trigger_groups_activation'
    )
  })

  it('keeps v1 behaviour when version is missing or 1', async () => {
    // version 1 + v1 eventTriggers must go through the v1 gate exactly as before.
    currentSessionRecording = { version: 1, eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(nativeStart).not.toHaveBeenCalled()
    expect((posthog as any).sessionProps.$sdk_debug_replay_remote_trigger_matching_config).toBeUndefined()

    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))

    // A v2 config that loses its groups on a later reload falls back to v1 and records normally.
    currentSessionRecording = { version: 2, triggerGroups: [], endpoint: '/s/' }
    await posthog.reloadFeatureFlagsAsync()
    await wait(50)
    expect(replay.stopRecording).not.toHaveBeenCalled()
    expect((posthog as any).sessionProps.$sdk_debug_replay_remote_trigger_matching_config).toBeUndefined()
  })

  it('records nothing under a v2 config whose every group is unusable, whatever the v1 fields say', async () => {
    currentSessionRecording = {
      ...v2Config([{ id: '', name: 'No id', sampleRate: 0, conditions: { matchType: 'all' } }]),
      sampleRate: '1.0',
      linkedFlag: null,
      eventTriggers: [],
    }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await posthog.reloadFeatureFlagsAsync()
    await wait(50)
    await waitForNativePluginEvaluation(posthog)

    expect(nativeStart).not.toHaveBeenCalled()
    expect((posthog as any)._sessionReplayTriggerGroups).toEqual([])
    expect((posthog as any).sessionProps.$sdk_debug_replay_remote_trigger_matching_config).toEqual('v2_trigger_groups')
    expect((posthog as any).sessionProps.$sdk_debug_replay_trigger_groups_count).toEqual(0)

    await posthog.startSessionRecording()
    expect(nativeStart).not.toHaveBeenCalled()
    expect(nativeResume).not.toHaveBeenCalled()
  })

  it('restores a recording the app started on opt-in without waiting on a legacy eventTriggers key in a v2 config', async () => {
    // v2 replaces the v1 event triggers even when the config still carries them, so with replay
    // not enabled the restore must not hold the app's recording until a v1 trigger fires.
    currentSessionRecording = {
      ...v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: { matchType: 'all' } }]),
      eventTriggers: ['$pageview'],
    }
    await warmup()
    replay.isEnabled.mockImplementation(async () => true)

    posthog = newPostHog({ enableSessionReplay: false })
    await posthog.ready()
    await posthog.startSessionRecording()
    expect(nativeResume).toHaveBeenCalledTimes(1)
    // The launch's flags load evaluates the app's recording under its groups; let it land first.
    await wait(50)
    await waitForNativePluginEvaluation(posthog)

    await posthog.optOut()
    await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))

    await posthog.optIn()
    await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalledTimes(2))
  })

  describe('an explicit startSessionRecording()', () => {
    const flagGroup = {
      id: 'g1',
      name: 'Flagged',
      sampleRate: 1,
      conditions: { matchType: 'any', flag: { flag: 'replay-flag' } },
    }

    it('waits for a pending group with replay off, and a matching event starts it', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.startSessionRecording()
      expect(nativeResume).not.toHaveBeenCalled()

      posthog.capture('purchase')
      await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalledTimes(1))
    })

    it('waits for a pending group with replay on, and a matching event starts it', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()

      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      await posthog.startSessionRecording()
      expect(nativeStart).not.toHaveBeenCalled()
      expect(nativeResume).not.toHaveBeenCalled()

      posthog.capture('purchase')
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    })

    it('waits for a pending flag leg, and a flags load that turns the flag on starts it', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.reloadFeatureFlagsAsync()
      await posthog.startSessionRecording()
      expect(nativeResume).not.toHaveBeenCalled()

      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalledTimes(1))
    })

    it('does not record a session the groups sample out', async () => {
      currentSessionRecording = v2Config([{ id: 'g1', name: 'None', sampleRate: 0, conditions: { matchType: 'all' } }])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.startSessionRecording()
      await posthog.reloadFeatureFlagsAsync()
      posthog.capture('purchase')
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeResume).not.toHaveBeenCalled()
      expect(nativeStart).not.toHaveBeenCalled()
    })

    it('keeps a start the groups sampled out, and starts it once a later config raises the rate', async () => {
      currentSessionRecording = v2Config([
        { id: 'g1', name: 'No one', sampleRate: 0, conditions: { matchType: 'all' } },
      ])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.reloadFeatureFlagsAsync()
      await posthog.startSessionRecording()
      await wait(100)
      expect(nativeResume).not.toHaveBeenCalled()
      expect(nativeStart).not.toHaveBeenCalled()

      currentSessionRecording = v2Config([
        { id: 'g1', name: 'Everyone', sampleRate: 1, conditions: { matchType: 'all' } },
      ])
      await posthog.reloadFeatureFlagsAsync()
      await waitForExpect(2000, () =>
        expect(nativeResume.mock.calls.length + nativeStart.mock.calls.length).toBeGreaterThan(0)
      )
    })

    it.each([true, false])(
      'does not re-evaluate on every matching event once the group sampled the session out (enableSessionReplay=%s)',
      async (enabled) => {
        currentSessionRecording = v2Config([
          { id: 'g1', name: 'None', sampleRate: 0, conditions: { matchType: 'any', events: [{ name: 'purchase' }] } },
        ])
        await warmup()
        replay.isEnabled.mockImplementation(async () => true)

        posthog = newPostHog({ enableSessionReplay: enabled })
        await posthog.ready()
        await wait(50)
        await posthog.startSessionRecording()
        await wait(50)
        replay.stopRecording.mockClear()
        const evaluate = vi.spyOn(posthog as any, '_evaluateAndStartSessionReplay')

        for (let i = 0; i < 5; i++) {
          posthog.capture('purchase')
          await wait(50)
          await waitForNativePluginEvaluation(posthog)
        }
        expect(nativeResume).not.toHaveBeenCalled()
        expect(replay.stopRecording.mock.calls.length).toBeLessThanOrEqual(1)
        expect(evaluate.mock.calls.length).toBeLessThanOrEqual(1)
      }
    )

    it('stops an initialized native once, not on every matching event, when a new manual session samples out', async () => {
      const group = {
        id: 'g1',
        name: 'Half',
        sampleRate: 0.5,
        conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
      }
      currentSessionRecording = v2Config([group])
      await warmup()
      const inId = sessionIdSampled('g1', 0.5, true)
      const outId = sessionIdSampled('g1', 0.5, false)
      const uuid = vi.spyOn(uuidModule, 'uuidv7').mockReturnValue(inId)
      try {
        replay.isEnabled.mockImplementation(async () => true)
        posthog = newPostHog({ enableSessionReplay: false })
        await posthog.ready()
        await posthog.startSessionRecording()
        posthog.capture('purchase')
        await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalled())

        uuid.mockReturnValue(outId)
        await posthog.startSessionRecording(false)
        await wait(50)
        replay.stopRecording.mockClear()
        replay.startRecording.mockClear()
        nativeResume.mockClear()
        const evaluate = vi.spyOn(posthog as any, '_evaluateAndStartSessionReplay')

        for (let i = 0; i < 5; i++) {
          posthog.capture('purchase')
          await wait(50)
          await waitForNativePluginEvaluation(posthog)
        }
        expect(nativeResume).not.toHaveBeenCalled()
        expect(replay.stopRecording.mock.calls.length).toBeLessThanOrEqual(1)
        expect(evaluate.mock.calls.length).toBeLessThanOrEqual(1)
      } finally {
        uuid.mockRestore()
      }
    })

    it('retries a start native refused, after the timer retries are spent, on a matching event', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()
      replay.isEnabled.mockImplementation(async () => false)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.startSessionRecording()
      expect(nativeResume).not.toHaveBeenCalled()

      posthog.capture('purchase')
      await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalled())
      await waitForNativePluginEvaluation(posthog)

      // Exhaust the 1s..16s retry budget without waiting 31s.
      const request = (posthog as any)._manualRecordingStartRequest
      expect(request?.pending).toBe(true)
      clearTimeout(request.timer)
      request.timer = undefined
      request.retryCount = 5
      replay.startRecording.mockClear()
      nativeResume.mockClear()

      replay.isEnabled.mockImplementation(async () => true)
      posthog.capture('purchase')
      await wait(300)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeResume).toHaveBeenCalled()
    })

    it('records when a group already records the session', async () => {
      currentSessionRecording = v2Config([
        purchaseGroup,
        { id: 'g2', name: 'Always', sampleRate: 1, conditions: { matchType: 'all' } },
      ])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.startSessionRecording()
      expect(nativeResume).toHaveBeenCalledTimes(1)
    })

    it('holds a new-session start in the session it rotated into, and a matching event starts it there', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      const originalSessionId = posthog.getSessionId()
      await posthog.startSessionRecording(false)
      expect(nativeResume).not.toHaveBeenCalled()
      const newSessionId = posthog.getSessionId()
      expect(newSessionId).not.toEqual(originalSessionId)

      posthog.capture('purchase')
      await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalledTimes(1))
      expect(nativeResume).toHaveBeenCalledWith(true)
      expect(posthog.getSessionId()).toEqual(newSessionId)
      expect(
        posthog.getPersistedProperty<any>(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation)?.sessionId
      ).toEqual(newSessionId)
      expect(replay.startSession.mock.calls.map(([id]) => id)).toEqual([newSessionId])
    })

    it('rotates once and starts a new-session start that a group already records', async () => {
      currentSessionRecording = v2Config([
        { id: 'g2', name: 'Always', sampleRate: 1, conditions: { matchType: 'all' } },
      ])
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      const originalSessionId = posthog.getSessionId()
      await posthog.startSessionRecording(false)
      const newSessionId = posthog.getSessionId()
      expect(newSessionId).not.toEqual(originalSessionId)
      expect(nativeResume).toHaveBeenCalledTimes(1)
      expect(nativeResume).toHaveBeenCalledWith(true)
      expect(replay.startSession.mock.calls.map(([id]) => id)).toEqual([newSessionId])
      expect(replay.endSession).toHaveBeenCalledTimes(1)
    })

    it('keeps the v1 new-session start rotating after native setup', async () => {
      currentSessionRecording = { endpoint: '/s/' }
      await warmup()
      replay.setup.mockClear()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      const originalSessionId = posthog.getSessionId()
      await posthog.startSessionRecording(false)
      const newSessionId = posthog.getSessionId()
      expect(newSessionId).not.toEqual(originalSessionId)
      expect(nativeResume).toHaveBeenCalledTimes(1)
      expect(nativeResume).toHaveBeenCalledWith(false)
      // setup() brought native up on the original session; the new-session start moves it on.
      expect(replay.setup.mock.calls.map(([id]) => id)).toEqual([originalSessionId])
      expect(replay.startSession.mock.calls.map(([id]) => id)).toEqual([newSessionId])
    })

    it('keeps the v1 explicit start ungated by v1 event triggers', async () => {
      currentSessionRecording = { eventTriggers: ['purchase'], endpoint: '/s/' }
      await warmup()
      replay.isEnabled.mockImplementation(async () => true)

      posthog = newPostHog({ enableSessionReplay: false })
      await posthog.ready()
      await posthog.startSessionRecording()
      expect(nativeResume).toHaveBeenCalledTimes(1)
    })
  })

  const rotateSession = (): void => {
    posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 31 * 60 * 1000)
    posthog.getSessionId()
  }

  it('stops native when an earlier start it refused is followed by an off decision', async () => {
    currentSessionRecording = v2Config([purchaseGroup])
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    replay.isEnabled.mockImplementation(async () => true)
    rotateSession()
    await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))

    // Native refuses the next start (e.g. its own flags aren't loaded), but that start still lifts
    // its stop hold, so native may resume by itself once its flags arrive.
    replay.isEnabled.mockImplementation(async () => false)
    posthog.capture('purchase')
    await waitForExpect(2000, () => expect(nativeResume).toHaveBeenCalledTimes(1))
    await wait(50)

    rotateSession()
    await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(2))
  })
  describe('an explicit stopSessionRecording()', () => {
    const flagGroup = {
      id: 'g1',
      name: 'Flagged',
      sampleRate: 1,
      conditions: { matchType: 'any', flag: { flag: 'replay-flag' } },
    }

    const reloadFlags = async (flags: Record<string, any>): Promise<void> => {
      currentFlags = flags
      await posthog.reloadFeatureFlagsAsync()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
    }

    const startsCount = (): number => nativeStart.mock.calls.length + nativeResume.mock.calls.length

    beforeEach(async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()
      posthog = newPostHog()
      await posthog.ready()
      await wait(50)
      expect(startsCount()).toBe(0)

      await reloadFlags({ 'replay-flag': true })
      expect(nativeStart).toHaveBeenCalledTimes(1)
      replay.isEnabled.mockImplementation(async () => true)
    })

    it('holds across flags reloads that make the group eligible again', async () => {
      await posthog.stopSessionRecording()
      await reloadFlags({ 'replay-flag': false })
      await reloadFlags({ 'replay-flag': true })
      expect(startsCount()).toBe(1)
    })

    it('holds when made while an ineligible group had already paused the recorder', async () => {
      await reloadFlags({ 'replay-flag': false })
      expect(replay.stopRecording).toHaveBeenCalled()
      expect((posthog as any)._sessionReplayRecordingActive).toBe(false)

      await posthog.stopSessionRecording()
      await reloadFlags({ 'replay-flag': true })
      expect(startsCount()).toBe(1)
    })

    it('holds across a session rotation and a matching event in the new session', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await reloadFlags({})
      await posthog.stopSessionRecording()

      rotateSession()
      posthog.capture('purchase')
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation)).toBeFalsy()
      expect(startsCount()).toBe(1)
    })

    it('activates no group on a matching event', async () => {
      currentSessionRecording = v2Config([purchaseGroup])
      await reloadFlags({})
      await posthog.stopSessionRecording()
      const evaluate = vi.spyOn(posthog as any, '_evaluateAndStartSessionReplay')

      posthog.capture('purchase')
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation)).toBeFalsy()
      expect((posthog as any)._triggerGroupsEvaluator.getActivation()?.eventGroupIds ?? []).toEqual([])
      expect(evaluate).not.toHaveBeenCalled()
      expect(startsCount()).toBe(1)
    })

    it('is lifted by startSessionRecording()', async () => {
      await posthog.stopSessionRecording()
      await reloadFlags({ 'replay-flag': true })
      expect(startsCount()).toBe(1)

      await posthog.startSessionRecording()
      expect(startsCount()).toBe(2)
    })

    it('is lifted by a startSessionRecording() native refuses, so a later eligible reload starts', async () => {
      await posthog.stopSessionRecording()
      await reloadFlags({ 'replay-flag': true })

      replay.isEnabled.mockImplementation(async () => false)
      await posthog.startSessionRecording()
      expect(startsCount()).toBe(2)

      replay.isEnabled.mockImplementation(async () => true)
      await reloadFlags({ 'replay-flag': true })
      expect(startsCount()).toBe(3)
      expect((posthog as any)._sessionReplayRecordingActive).toBe(true)
    })

    describe('then a startSessionRecording() in the same session', () => {
      const checkoutGroup = (properties: any[] = []): any => ({
        id: 'g1',
        name: 'Checkout screens',
        sampleRate: 1,
        conditions: { matchType: 'any', urls: [{ url: '^checkout', matching: 'regex' }], properties },
      })
      const activation = (): any =>
        posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayTriggerGroupsActivation)

      it('activates the group of the screen opened while stopped', async () => {
        currentSessionRecording = v2Config([checkoutGroup()])
        await reloadFlags({})
        await posthog.stopSessionRecording()
        const sessionId = posthog.getSessionId()

        await posthog.screen('checkout-step-2')
        await wait(50)
        expect(activation()).toBeFalsy()

        await posthog.startSessionRecording()
        expect(posthog.getSessionId()).toEqual(sessionId)
        expect(activation()).toEqual({ sessionId, eventGroupIds: [], screenGroupIds: ['g1'] })
        expect(startsCount()).toBe(2)
      })

      it('leaves the group pending when the screen opened while stopped does not match', async () => {
        currentSessionRecording = v2Config([checkoutGroup()])
        await reloadFlags({})
        await posthog.stopSessionRecording()

        await posthog.screen('Home')
        await posthog.startSessionRecording()
        expect(activation()).toBeFalsy()
        expect(startsCount()).toBe(1)
      })

      it('does not check a screen again that was checked live and did not match', async () => {
        currentSessionRecording = v2Config([
          checkoutGroup([{ key: 'plan', type: 'person', operator: 'exact', value: 'pro' }]),
        ])
        await reloadFlags({})
        await posthog.screen('checkout-step-2')
        await wait(50)
        expect(activation()).toBeFalsy()

        posthog.setPersistedProperty(PostHogPersistedProperty.PersonProperties, { plan: 'pro' })
        await posthog.stopSessionRecording()
        await posthog.startSessionRecording()
        expect(activation()).toBeFalsy()
        expect(startsCount()).toBe(1)
      })

      it('checks the remembered screen on the next start when a groups reload came while stopped', async () => {
        currentSessionRecording = v2Config([{ ...checkoutGroup(), id: 'g1' }])
        await reloadFlags({})
        await posthog.stopSessionRecording()
        const sessionId = posthog.getSessionId()
        await posthog.screen('checkout-step-2')
        await wait(50)
        const before = startsCount()

        await reloadFlags({})
        expect(startsCount()).toBe(before)
        expect(activation()).toBeFalsy()

        await posthog.startSessionRecording()
        expect(activation()).toEqual({ sessionId, eventGroupIds: [], screenGroupIds: ['g1'] })
        expect(startsCount()).toBe(before + 1)
      })
    })
  })

  // A session id the given group samples in (or out), picked through the SDK's own sampling hash.
  const sessionIdSampled = (groupId: string, rate: number, sampledIn: boolean): string => {
    for (let i = 0; i < 1000; i++) {
      const id = `01934000-0000-7000-8000-${i.toString(16).padStart(12, '0')}`
      if (sampleOnTriggerProperty(id + groupId, rate) === sampledIn) {
        return id
      }
    }
    throw new Error('no session id found')
  }

  it('re-evaluates a new session when the first one sampled out before native initialized', async () => {
    currentSessionRecording = v2Config([{ id: 'g1', sampleRate: 0.5, conditions: {} }])
    await warmup()

    const outId = sessionIdSampled('g1', 0.5, false)
    const inId = sessionIdSampled('g1', 0.5, true)
    const uuid = vi.spyOn(uuidModule, 'uuidv7').mockReturnValue(outId)
    try {
      posthog = newPostHog({
        preloadFeatureFlags: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      await posthog.ready()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(posthog.getSessionId()).toBe(outId)
      expect(nativeStart).not.toHaveBeenCalled()

      uuid.mockReturnValue(inId)
      rotateSession()
      posthog.capture('ordinary_event_after_inactivity')
      expect(posthog.getSessionId()).toBe(inId)

      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    } finally {
      uuid.mockRestore()
    }
  })

  describe('a manual start held by sampling with replay off', () => {
    const startSampledOut = async (): Promise<{ inId: string; uuid: ReturnType<typeof vi.spyOn> }> => {
      currentSessionRecording = v2Config([{ id: 'g1', sampleRate: 0.5, conditions: {} }])
      await warmup()
      const outId = sessionIdSampled('g1', 0.5, false)
      const inId = sessionIdSampled('g1', 0.5, true)
      const uuid = vi.spyOn(uuidModule, 'uuidv7').mockReturnValue(outId)
      posthog = newPostHog({
        enableSessionReplay: false,
        preloadFeatureFlags: false,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      await posthog.ready()
      await wait(50)
      return { inId, uuid }
    }

    it('starts in the next session once it samples in after inactivity', async () => {
      const { inId, uuid } = await startSampledOut()
      try {
        await posthog.startSessionRecording()
        await wait(100)
        expect(nativeResume).not.toHaveBeenCalled()
        expect(nativeStart).not.toHaveBeenCalled()

        uuid.mockReturnValue(inId)
        rotateSession()
        expect(posthog.getSessionId()).toBe(inId)

        await waitForExpect(2000, () =>
          expect(nativeResume.mock.calls.length + nativeStart.mock.calls.length).toBeGreaterThan(0)
        )
      } finally {
        uuid.mockRestore()
      }
    })

    it('does not revive a request the app stopped when the session rotates', async () => {
      const { inId, uuid } = await startSampledOut()
      try {
        await posthog.startSessionRecording()
        await posthog.stopSessionRecording()
        await wait(100)

        uuid.mockReturnValue(inId)
        rotateSession()
        expect(posthog.getSessionId()).toBe(inId)
        await wait(300)

        expect(nativeResume).not.toHaveBeenCalled()
        expect(nativeStart).not.toHaveBeenCalled()
      } finally {
        uuid.mockRestore()
      }
    })
  })

  it.each([true, false])(
    'stops native when a new manual session samples out (enableSessionReplay=%s)',
    async (enabled) => {
      currentSessionRecording = v2Config([
        { id: 'g1', name: 'Half', sampleRate: 0.5, conditions: { matchType: 'all' } },
      ])
      await warmup()

      const inId = sessionIdSampled('g1', 0.5, true)
      const outId = sessionIdSampled('g1', 0.5, false)
      const uuid = vi.spyOn(uuidModule, 'uuidv7').mockReturnValue(inId)
      try {
        replay.isEnabled.mockImplementation(async () => true)
        posthog = newPostHog({
          enableSessionReplay: enabled,
          preloadFeatureFlags: false,
          capturePushNotificationSubscriptions: false,
          capturePushNotificationOpened: false,
          errorTracking: { autocapture: false },
        })
        await posthog.ready()
        await wait(50)
        await posthog.startSessionRecording()
        expect(posthog.getSessionId()).toBe(inId)
        expect(replay.startRecording).toHaveBeenCalled()
        replay.stopRecording.mockClear()

        uuid.mockReturnValue(outId)
        await posthog.startSessionRecording(false)
        await wait(100)
        expect(posthog.getSessionId()).toBe(outId)
        expect(replay.stopRecording).toHaveBeenCalled()
      } finally {
        uuid.mockRestore()
      }
    }
  )

  const configOnlyFetch = (configResponses: any[]): string[] => {
    const requests: string[] = []
    ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
      requests.push(String(url))
      const res = String(url).includes('/config') ? (configResponses.shift() ?? { status: 'ok' }) : { status: 'ok' }
      return { status: 200, json: () => Promise.resolve(res) }
    })
    return requests
  }

  it.each([{ preloadFeatureFlags: false }, { disableRemoteFeatureFlags: true }])(
    'applies a fresh /config replay config without a flags load (%o)',
    async (flagsOption) => {
      currentSessionRecording = v2Config([{ id: 'g1', sampleRate: 1, conditions: {} }])
      await warmup()

      configOnlyFetch([])
      posthog = newPostHog({
        ...flagsOption,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      await posthog.ready()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeStart).toHaveBeenCalledTimes(1)
      replay.isEnabled.mockImplementation(async () => true)

      const requests = configOnlyFetch([
        {
          hasFeatureFlags: true,
          sessionRecording: v2Config([{ id: 'g1', sampleRate: 0, conditions: {} }]),
        },
      ])
      await posthog.reloadRemoteConfigAsync()
      await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))
      expect(requests.some((url) => url.includes('/flags'))).toBe(false)
    }
  )

  it.each([{ preloadFeatureFlags: false }, { disableRemoteFeatureFlags: true }])(
    'stops a recorder started from the cached config when a fresh /config disables recording for the project (%o)',
    async (flagsOption) => {
      currentSessionRecording = v2Config([{ id: 'g1', sampleRate: 1, conditions: {} }])
      await warmup()

      configOnlyFetch([])
      posthog = newPostHog({
        ...flagsOption,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      await posthog.ready()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeStart).toHaveBeenCalledTimes(1)
      replay.isEnabled.mockImplementation(async () => true)

      const requests = configOnlyFetch([{ hasFeatureFlags: true, sessionRecording: false }])
      await posthog.reloadRemoteConfigAsync()
      await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))
      expect(requests.some((url) => url.includes('/flags'))).toBe(false)
    }
  )

  it.each([{ preloadFeatureFlags: false }, { disableRemoteFeatureFlags: true }])(
    'keeps replay off when a fresh /config disables recording for the project (%o)',
    async (flagsOption) => {
      currentSessionRecording = v2Config([{ id: 'g1', sampleRate: 0, conditions: {} }])
      await warmup()

      configOnlyFetch([])
      posthog = newPostHog({
        ...flagsOption,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      await posthog.ready()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeStart).not.toHaveBeenCalled()

      // Core drops the cached replay config for an explicit `false`; that must not read as
      // "no restrictions" and start the native recorder.
      const requests = configOnlyFetch([{ hasFeatureFlags: true, sessionRecording: false }])
      await posthog.reloadRemoteConfigAsync()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)

      expect(nativeStart).not.toHaveBeenCalled()
      expect(nativeResume).not.toHaveBeenCalled()
      expect(requests.some((url) => url.includes('/flags'))).toBe(false)

      // The groups armed before the disable must not re-evaluate the next session as unrestricted.
      rotateSession()
      posthog.capture('ordinary_event_after_inactivity')
      await wait(50)
      await waitForNativePluginEvaluation(posthog)

      expect(nativeStart).not.toHaveBeenCalled()
      expect(nativeResume).not.toHaveBeenCalled()

      // Nor may a later flags evaluation read the dropped config as unrestricted.
      posthog.updateFlags({})
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeStart).not.toHaveBeenCalled()
      expect(nativeResume).not.toHaveBeenCalled()

      // Nor an app restart with the disabled /config cached.
      await posthog.shutdown()
      configOnlyFetch([{ hasFeatureFlags: true, sessionRecording: false }])
      posthog = newPostHog({
        ...flagsOption,
        capturePushNotificationSubscriptions: false,
        capturePushNotificationOpened: false,
        errorTracking: { autocapture: false },
      })
      await posthog.ready()
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
      expect(nativeStart).not.toHaveBeenCalled()
      expect(nativeResume).not.toHaveBeenCalled()

      // Re-enabling the project with a recording group applies again.
      configOnlyFetch([
        { hasFeatureFlags: true, sessionRecording: v2Config([{ id: 'g1', sampleRate: 1, conditions: {} }]) },
      ])
      await posthog.reloadRemoteConfigAsync()
      await waitForExpect(2000, () => expect(nativeStart).toHaveBeenCalledTimes(1))
    }
  )

  describe('with a modelled native recorder', () => {
    const originalSetup = replay.setup
    const originalSetOptOut = replay.setOptOut
    const originalSetMinimumDuration = replay.setSessionReplayMinimumDuration
    // Models the native recorder: setup() starts it only when asked to, and startRecording() only
    // when native accepts (it refuses until its remote config loads).
    let nativeAccepts = true
    let nativeRecording = false
    const setup = vi.fn(async (_sessionId: string, _sdkOptions: any, pluginConfig: any) => {
      nativeRecording = pluginConfig.sessionReplay.enabled && nativeAccepts
    })
    const replayEnabledAtSetup = (): boolean[] => setup.mock.calls.map(([, , config]) => config.sessionReplay.enabled)
    const setMinimumDuration = vi.fn(async (_minimumDurationMs: number | null): Promise<boolean> => true)

    beforeEach(() => {
      nativeAccepts = true
      nativeRecording = false
      setup.mockClear()
      ;(replay as any).setup = setup
      ;(replay as any).setOptOut = vi.fn(async () => {})
      setMinimumDuration.mockReset()
      setMinimumDuration.mockResolvedValue(true)
      ;(replay as any).setSessionReplayMinimumDuration = setMinimumDuration
      replay.isEnabled.mockImplementation(async () => nativeRecording)
      replay.startRecording.mockImplementation(async () => {
        nativeRecording = nativeAccepts
      })
      replay.stopRecording.mockImplementation(async () => {
        nativeRecording = false
      })
    })

    afterEach(() => {
      vi.useRealTimers()
      ;(replay as any).setup = originalSetup
      ;(replay as any).setOptOut = originalSetOptOut
      ;(replay as any).setSessionReplayMinimumDuration = originalSetMinimumDuration
      replay.startRecording.mockImplementation(async () => {})
      replay.stopRecording.mockImplementation(async () => {})
    })

    const settle = async (): Promise<void> => {
      await wait(50)
      await waitForNativePluginEvaluation(posthog)
    }

    const flagGroup = {
      id: 'g1',
      name: 'Flagged',
      sampleRate: 1,
      conditions: { matchType: 'any', flag: { flag: 'replay-flag' } },
    }

    // Nothing else brings native up early, so the group's activation is what sets native up.
    const replayOnlyOptions = {
      capturePushNotificationSubscriptions: false,
      capturePushNotificationOpened: false,
      errorTracking: { autocapture: false },
    }

    it('sets native up with replay off and starts the recorder explicitly', async () => {
      currentSessionRecording = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])
      await warmup()
      setup.mockClear()

      posthog = newPostHog()
      await posthog.ready()
      await settle()

      expect(replayEnabledAtSetup()).toEqual([false])
      expect(replay.startRecording.mock.calls).toEqual([[true]])
      expect(nativeRecording).toBe(true)
      expect(nativeStart).not.toHaveBeenCalled()
    })

    it('stops native on a JS pause without ever setting it up to start on its own', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': true }
      await warmup()
      setup.mockClear()

      posthog = newPostHog()
      await posthog.ready()
      await settle()
      expect(nativeRecording).toBe(true)

      currentFlags = { 'replay-flag': false }
      await posthog.reloadFeatureFlagsAsync()
      await settle()

      expect(replay.stopRecording).toHaveBeenCalled()
      expect(nativeRecording).toBe(false)
      expect(replayEnabledAtSetup()).not.toContain(true)
    })

    it('keeps native automatic replay on for a v1 config', async () => {
      currentSessionRecording = { endpoint: '/s/' }
      await warmup()
      setup.mockClear()

      posthog = newPostHog()
      await posthog.ready()
      await settle()

      expect(replayEnabledAtSetup()).toEqual([true])
      expect(replay.startRecording).not.toHaveBeenCalled()
    })

    it.each([
      ['', false],
      [', with a flags load while stopped', true],
    ])(
      'keeps a v1 new-session start the event trigger has not opened for that session over the next flags load%s',
      async (_, reloadWhileStopped) => {
        currentSessionRecording = { version: 1, eventTriggers: ['$pageview'], endpoint: '/s/' }
        await warmup()
        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()
        expect(nativeRecording).toBe(false)

        posthog.capture('$pageview')
        await wait(150)
        await settle()
        expect(nativeRecording).toBe(true)
        const triggeredSession = posthog.getSessionId()

        await posthog.stopSessionRecording()
        await settle()
        if (reloadWhileStopped) {
          await posthog.reloadFeatureFlagsAsync()
          await settle()
        }
        await posthog.startSessionRecording(false)
        await settle()
        expect(nativeRecording).toBe(true)
        expect(posthog.getSessionId()).not.toBe(triggeredSession)

        currentFlags = { 'some-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(true)
      }
    )

    it('retries a refused start on a timer and on flags reloads, and stops once started', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()

      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()
      expect(replay.startRecording).not.toHaveBeenCalled()

      vi.useFakeTimers()
      nativeAccepts = false
      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      expect(replay.startRecording).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1000)
      expect(replay.startRecording).toHaveBeenCalledTimes(2)

      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      expect(replay.startRecording).toHaveBeenCalledTimes(3)

      nativeAccepts = true
      await vi.advanceTimersByTimeAsync(4000)
      expect(replay.startRecording).toHaveBeenCalledTimes(4)
      expect(nativeRecording).toBe(true)

      await vi.advanceTimersByTimeAsync(60000)
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      expect(replay.startRecording).toHaveBeenCalledTimes(4)
    })

    it('gives up retrying on the timer after the bounded delays', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()

      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()

      vi.useFakeTimers()
      nativeAccepts = false
      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(120000)
      expect(replay.startRecording).toHaveBeenCalledTimes(6)
    })

    it('does not spend the timer retry budget on event-driven retries', async () => {
      currentSessionRecording = v2Config([
        { id: 'g1', name: 'Taps', sampleRate: 1, conditions: { matchType: 'any', events: [{ name: 'tap' }] } },
      ])
      await warmup()

      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()
      expect(replay.startRecording).not.toHaveBeenCalled()

      vi.useFakeTimers()
      nativeAccepts = false
      for (let i = 0; i < 6; i++) {
        posthog.capture('tap')
        await vi.advanceTimersByTimeAsync(0)
        await waitForNativePluginEvaluation(posthog)
        await vi.advanceTimersByTimeAsync(0)
      }
      expect(replay.startRecording).toHaveBeenCalledTimes(6)

      nativeAccepts = true
      await vi.advanceTimersByTimeAsync(1000)
      expect(nativeRecording).toBe(true)
    })

    it('gives a later wanted start a fresh timer retry budget after an off decision', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()

      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()

      vi.useFakeTimers()
      nativeAccepts = false
      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(120000)
      expect(replay.startRecording).toHaveBeenCalledTimes(6)

      currentFlags = { 'replay-flag': false }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      await waitForNativePluginEvaluation(posthog)

      rotateSession()
      await vi.advanceTimersByTimeAsync(0)
      await waitForNativePluginEvaluation(posthog)
      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      await waitForNativePluginEvaluation(posthog)
      expect(replay.startRecording).toHaveBeenCalledTimes(7)
      expect(nativeRecording).toBe(false)

      nativeAccepts = true
      await vi.advanceTimersByTimeAsync(1000)
      expect(nativeRecording).toBe(true)
    })

    it('does not re-arm the timer retry from an evaluation in flight at shutdown', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()

      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()
      expect(replay.startRecording).not.toHaveBeenCalled()

      vi.useFakeTimers()
      nativeAccepts = false
      let release!: () => void
      replay.startRecording.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = () => {
              nativeRecording = nativeAccepts
              resolve()
            }
          })
      )
      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      expect(replay.startRecording).toHaveBeenCalledTimes(1)

      void posthog.shutdown()
      release()
      await vi.advanceTimersByTimeAsync(1500)
      nativeAccepts = true
      await vi.advanceTimersByTimeAsync(60000)
      expect(replay.startRecording).toHaveBeenCalledTimes(1)
    })

    it('cancels the timer retry on stop', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()

      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()

      vi.useFakeTimers()
      nativeAccepts = false
      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await vi.advanceTimersByTimeAsync(0)
      expect(replay.startRecording).toHaveBeenCalledTimes(1)

      await posthog.stopSessionRecording()
      await vi.advanceTimersByTimeAsync(0)
      const attempts = replay.startRecording.mock.calls.length
      expect((posthog as any)._automaticStartRetry?.timer).toBeUndefined()
      await vi.advanceTimersByTimeAsync(60000)
      expect(replay.startRecording).toHaveBeenCalledTimes(attempts)
    })

    describe('a v1 automatic start native refused', () => {
      // Push brings native up with replay off, so the linked flag turning on resumes that instance.
      const refuseV1Start = async (): Promise<void> => {
        currentSessionRecording = { endpoint: '/s/', linkedFlag: 'replay-flag' }
        currentFlags = { 'replay-flag': false }
        await warmup()
        posthog = newPostHog()
        await posthog.ready()
        await settle()
        expect(replay.startRecording).not.toHaveBeenCalled()

        vi.useFakeTimers()
        nativeAccepts = false
        currentFlags = { 'replay-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await vi.advanceTimersByTimeAsync(0)
        expect(replay.startRecording).toHaveBeenCalledTimes(1)
        expect((posthog as any)._automaticStartRetry?.timer).toBeDefined()
      }

      it('gives up retrying on the timer after the bounded delays', async () => {
        await refuseV1Start()

        await vi.advanceTimersByTimeAsync(120000)

        expect(replay.startRecording).toHaveBeenCalledTimes(6)
        expect((posthog as any)._automaticStartRetry?.timer).toBeUndefined()
      })

      it('is cancelled by optOut()', async () => {
        await refuseV1Start()

        const optOut = posthog.optOut()
        expect((posthog as any)._automaticStartRetry).toBeUndefined()
        await optOut
        nativeAccepts = true
        await vi.advanceTimersByTimeAsync(60000)

        expect(replay.startRecording).toHaveBeenCalledTimes(1)
        expect(nativeRecording).toBe(false)
      })

      it('is cancelled by reset()', async () => {
        await refuseV1Start()

        currentFlags = { 'replay-flag': false }
        posthog.reset()
        expect((posthog as any)._automaticStartRetry).toBeUndefined()
        nativeAccepts = true
        await vi.advanceTimersByTimeAsync(60000)

        expect(replay.startRecording).toHaveBeenCalledTimes(1)
        expect(nativeRecording).toBe(false)
      })
    })

    it('restarts native when a group activates in the session a held new-session start rotated into', async () => {
      currentSessionRecording = v2Config([
        { id: 'g1', name: 'Taps', sampleRate: 1, conditions: { matchType: 'any', events: [{ name: 'tap' }] } },
      ])
      await warmup()
      posthog = newPostHog(replayOnlyOptions)
      await posthog.ready()
      await settle()
      posthog.capture('tap')
      await settle()
      expect(nativeRecording).toBe(true)

      await posthog.startSessionRecording(false)
      await settle()
      expect(nativeRecording).toBe(false)
      replay.startRecording.mockClear()

      posthog.capture('tap')
      await settle()

      expect(replay.startRecording).toHaveBeenCalled()
      expect(nativeRecording).toBe(true)
    })

    it('stops a recording the app started with replay off when its group turns ineligible, and resumes it once eligible again', async () => {
      currentFlags = { 'replay-flag': true }
      currentSessionRecording = v2Config([flagGroup])
      await warmup()
      posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
      await posthog.ready()
      await posthog.startSessionRecording()
      await settle()
      expect(nativeRecording).toBe(true)
      replay.stopRecording.mockClear()

      currentFlags = { 'replay-flag': false }
      await posthog.reloadFeatureFlagsAsync()
      await settle()

      expect(replay.stopRecording).toHaveBeenCalled()
      expect(nativeRecording).toBe(false)

      currentFlags = { 'replay-flag': true }
      await posthog.reloadFeatureFlagsAsync()
      await settle()

      expect(nativeRecording).toBe(true)
    })

    describe('a recording the app started with replay off that its group turns ineligible', () => {
      const startByApp = async (group: any = flagGroup): Promise<void> => {
        currentFlags = { 'replay-flag': true }
        currentSessionRecording = v2Config([group])
        await warmup()
        posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
        await posthog.ready()
        await posthog.startSessionRecording()
        await settle()
        expect(nativeRecording).toBe(true)
      }

      it('still starts a new session for a startSessionRecording(false) queued behind the evaluation', async () => {
        await startByApp()
        const sessionBefore = posthog.getSessionId()

        let release!: () => void
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        ;(posthog as any)._sessionReplayEvalChain = (posthog as any)._sessionReplayEvalChain.then(() => held)
        currentFlags = { 'replay-flag': false }
        const reload = posthog.reloadFeatureFlagsAsync()
        await wait(50)
        const start = posthog.startSessionRecording(false)
        release()
        await reload
        await start
        await settle()

        expect(posthog.getSessionId()).not.toBe(sessionBefore)
      })

      it('resumes it after reset() once the group is eligible again', async () => {
        await startByApp()
        currentFlags = { 'replay-flag': false }
        await posthog.reloadFeatureFlagsAsync()
        await settle()
        expect(nativeRecording).toBe(false)

        posthog.reset()
        await settle()
        currentFlags = { 'replay-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(true)
      })

      it('keeps its groups armed across reset(), so native never gets the flat minimum in between', async () => {
        await startByApp()
        currentFlags = { 'replay-flag': false }
        await posthog.reloadFeatureFlagsAsync()
        await settle()
        expect(nativeRecording).toBe(false)
        setMinimumDuration.mockClear()

        posthog.reset()
        await settle()
        currentFlags = { 'replay-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(true)
        expect(setMinimumDuration.mock.calls.map(([ms]) => ms)).not.toContain(null)
      })

      it('keeps its groups armed through a later evaluation, so an event matched during it resumes the recording', async () => {
        await startByApp({ ...flagGroup, conditions: { ...flagGroup.conditions, events: [{ name: 'purchase' }] } })
        currentFlags = { 'replay-flag': false }
        await posthog.reloadFeatureFlagsAsync()
        await settle()
        expect(nativeRecording).toBe(false)
        setMinimumDuration.mockClear()

        let release!: () => void
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        setMinimumDuration.mockImplementation(async () => {
          await held
          return true
        })
        await posthog.reloadFeatureFlagsAsync()
        await wait(50)
        posthog.capture('purchase')
        release()
        await settle()

        expect(nativeRecording).toBe(true)
        expect(setMinimumDuration.mock.calls.map(([ms]) => ms)).not.toContain(null)
      })
    })

    describe('a recording the app started with replay off before a config whose groups sample it out', () => {
      const v1Config = { version: 1, endpoint: '/s/' }
      const everyoneConfig = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])

      it.each([
        ['a v1 config', 'a remote config load', v1Config, false],
        ['a v1 config', 'a flags load', v1Config, true],
        ['a v2 group that samples it in', 'a remote config load', everyoneConfig, false],
        ['a v2 group that samples it in', 'a flags load', everyoneConfig, true],
      ])('stops it when started under %s, on %s', async (_, __, startConfig, viaFlags) => {
        currentSessionRecording = startConfig
        await warmup()
        posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
        await posthog.ready()
        await posthog.startSessionRecording()
        await settle()
        expect(nativeRecording).toBe(true)

        currentSessionRecording = v2Config([{ id: 'g1', name: 'No one', sampleRate: 0, conditions: {} }])
        if (viaFlags) {
          await posthog.reloadFeatureFlagsAsync()
        } else {
          await posthog.reloadRemoteConfigAsync()
        }
        await settle()

        expect(replay.stopRecording).toHaveBeenCalled()
        expect(nativeRecording).toBe(false)
      })
    })

    describe('a startSessionRecording() its groups hold with replay off', () => {
      const purchaseGroup = {
        id: 'g1',
        name: 'Purchase',
        sampleRate: 1,
        conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
      }

      const startHeld = async (resumeCurrent = true): Promise<void> => {
        currentSessionRecording = v2Config([purchaseGroup])
        await warmup()
        posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
        await posthog.ready()
        await posthog.startSessionRecording(resumeCurrent)
        await settle()
        expect(nativeRecording).toBe(false)
        replay.startRecording.mockClear()
      }

      it('survives reset() and starts once a matching event fires for the next user', async () => {
        await startHeld()

        posthog.reset()
        await settle()
        posthog.capture('purchase')
        await settle()

        expect(replay.startRecording).toHaveBeenCalled()
        expect(nativeRecording).toBe(true)
      })

      it.each([true, false])(
        'stays held in the session reset() starts until its groups pass (resumeCurrent=%s)',
        async (resumeCurrent) => {
          await startHeld(resumeCurrent)

          posthog.reset()
          const resetSession = posthog.getSessionId()
          await settle()

          expect(posthog.getSessionId()).toBe(resetSession)
          expect(replay.startRecording).not.toHaveBeenCalled()
          expect(nativeRecording).toBe(false)
        }
      )

      it('is ended by stopSessionRecording() after reset()', async () => {
        await startHeld()

        posthog.reset()
        await settle()
        await posthog.stopSessionRecording()
        posthog.capture('purchase')
        await settle()

        expect(replay.startRecording).not.toHaveBeenCalled()
        expect(nativeRecording).toBe(false)
      })
    })

    it('does not carry a start native refused across reset() into the next user session', async () => {
      currentSessionRecording = v2Config([
        {
          id: 'g1',
          name: 'Flag or purchase',
          sampleRate: 1,
          conditions: { matchType: 'any', flag: { flag: 'replay-flag' }, events: [{ name: 'purchase' }] },
        },
      ])
      currentFlags = { 'replay-flag': true }
      await warmup()
      posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
      await posthog.ready()
      await settle()

      nativeAccepts = false
      await posthog.startSessionRecording()
      await settle()
      expect(replay.startRecording).toHaveBeenCalled()
      expect(nativeRecording).toBe(false)

      nativeAccepts = true
      currentFlags = {}
      posthog.reset()
      await settle()
      await wait(100)
      replay.startRecording.mockClear()
      posthog.capture('purchase')
      await settle()
      await wait(100)
      await settle()

      expect(replay.startRecording).not.toHaveBeenCalled()
      expect(nativeRecording).toBe(false)
    })

    describe('the sampleRate sent to native', () => {
      const sampleRateAtSetup = (): number | undefined =>
        setup.mock.calls[0][2].sessionReplay.sdkReplayConfig.sampleRate

      const launchWithCachedConfig = async (
        sessionRecording: any,
        options: Record<string, any> = {}
      ): Promise<void> => {
        currentSessionRecording = sessionRecording
        // The remote rate comes from the cached /config, so serve the config there too.
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          const res = url.includes('flags')
            ? { featureFlags: currentFlags, sessionRecording }
            : { status: 'ok', sessionRecording }
          return { status: 200, json: () => Promise.resolve(res) }
        })
        await warmup()
        setup.mockClear()
        posthog = newPostHog({ ...replayOnlyOptions, ...options })
        await posthog.ready()
        await settle()
      }

      const everyone = { id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }

      it('is 1 under v2 without a local rate, ignoring the leftover v1 project rate', async () => {
        await launchWithCachedConfig({ ...v2Config([everyone]), sampleRate: 0.2 })

        expect(sampleRateAtSetup()).toBe(1)
      })

      it('is the local rate under v2', async () => {
        await launchWithCachedConfig(
          { ...v2Config([everyone]), sampleRate: 0.2 },
          { sessionReplayConfig: { sampleRate: 0.3 } }
        )

        expect(sampleRateAtSetup()).toBe(0.3)
      })

      it.each([2, -1])('is 1 under v2 when the local rate %s is invalid', async (invalidRate) => {
        await launchWithCachedConfig(v2Config([everyone]), { sessionReplayConfig: { sampleRate: invalidRate } })

        expect(sampleRateAtSetup()).toBe(1)
      })

      it('is the remote rate under v1 without a local rate', async () => {
        await launchWithCachedConfig({ endpoint: '/s/', sampleRate: 0.5 })

        expect(sampleRateAtSetup()).toBe(0.5)
      })

      it('is the local rate under v1 when both are set', async () => {
        await launchWithCachedConfig({ endpoint: '/s/', sampleRate: 0.5 }, { sessionReplayConfig: { sampleRate: 0.3 } })

        expect(sampleRateAtSetup()).toBe(0.3)
      })
    })

    describe('the minimum duration sent to native', () => {
      const minimumDurations = (): (number | null)[] => setMinimumDuration.mock.calls.map(([ms]) => ms)

      const launch = async (sessionRecording: any): Promise<void> => {
        currentSessionRecording = sessionRecording
        await warmup()
        setup.mockClear()
        setMinimumDuration.mockClear()
        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()
      }

      const slowGroup = { ...flagGroup, minDurationMs: 5000 }
      const fastGroup = {
        id: 'g2',
        name: 'Other flag',
        sampleRate: 1,
        minDurationMs: 2000,
        conditions: { matchType: 'any', flag: { flag: 'other-flag' } },
      }

      it('is the activated group minimum', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))

        expect(minimumDurations()).toEqual([5000])
      })

      it('lowers to the minimum of a second activated group', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup, fastGroup]))
        expect(minimumDurations()).toEqual([5000])

        currentFlags = { 'replay-flag': true, 'other-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(minimumDurations()).toEqual([5000, 2000])
      })

      it('is 0 when the activated group sets none', async () => {
        await launch(v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }]))

        expect(minimumDurations()).toEqual([0])
      })

      it('keeps the minimum while recording when before_send opts out during the group flag report', async () => {
        currentFlags = { 'replay-flag': true }
        currentSessionRecording = v2Config([slowGroup, fastGroup])
        await warmup()
        let optOutOnReport = false
        posthog = newPostHog({
          ...replayOnlyOptions,
          enableSessionReplay: false,
          before_send: (event: any) => {
            if (
              optOutOnReport &&
              event?.event === '$feature_flag_called' &&
              event.properties?.$feature_flag === 'other-flag'
            ) {
              posthog.optOut()
              return null
            }
            return event
          },
        })
        await posthog.ready()
        await posthog.startSessionRecording()
        await settle()
        expect(nativeRecording).toBe(true)
        const minimumsWhileRecordingOptedOut: unknown[] = []
        setMinimumDuration.mockImplementation(async (ms: unknown) => {
          if (posthog.optedOut && nativeRecording) {
            minimumsWhileRecordingOptedOut.push(ms)
          }
          return true
        })
        replay.stopRecording.mockImplementation(async () => {
          nativeRecording = false
        })

        optOutOnReport = true
        currentFlags = { 'replay-flag': true, 'other-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(posthog.optedOut).toBe(true)
        expect(nativeRecording).toBe(false)
        expect(minimumsWhileRecordingOptedOut).toEqual([])
      })

      it('keeps the minimum while recording when before_send stops the recording during the group flag report', async () => {
        currentFlags = { 'replay-flag': true }
        currentSessionRecording = v2Config([slowGroup, fastGroup])
        await warmup()
        let stopOnReport = false
        posthog = newPostHog({
          ...replayOnlyOptions,
          enableSessionReplay: false,
          before_send: (event: any) => {
            if (
              stopOnReport &&
              event?.event === '$feature_flag_called' &&
              event.properties?.$feature_flag === 'other-flag'
            ) {
              stopOnReport = false
              void posthog.stopSessionRecording()
            }
            return event
          },
        })
        await posthog.ready()
        await posthog.startSessionRecording()
        await settle()
        expect(nativeRecording).toBe(true)
        const minimumsAfterStopWhileRecording: unknown[] = []
        let stopAsked = false
        setMinimumDuration.mockImplementation(async (ms: unknown) => {
          if (stopAsked && nativeRecording) {
            minimumsAfterStopWhileRecording.push(ms)
          }
          return true
        })
        replay.stopRecording.mockImplementation(async () => {
          nativeRecording = false
        })
        const stop = posthog.stopSessionRecording.bind(posthog)
        posthog.stopSessionRecording = () => {
          stopAsked = true
          return stop()
        }

        stopOnReport = true
        currentFlags = { 'replay-flag': true, 'other-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(stopAsked).toBe(true)
        expect(nativeRecording).toBe(false)
        expect(minimumsAfterStopWhileRecording).toEqual([])
      })

      it('keeps the app recording when before_send resets during the group flag report', async () => {
        currentFlags = { 'replay-flag': true }
        currentSessionRecording = v2Config([slowGroup, fastGroup])
        await warmup()
        let resetOnReport = false
        posthog = newPostHog({
          ...replayOnlyOptions,
          enableSessionReplay: false,
          before_send: (event: any) => {
            if (
              resetOnReport &&
              event?.event === '$feature_flag_called' &&
              event.properties?.$feature_flag === 'other-flag'
            ) {
              resetOnReport = false
              posthog.reset()
            }
            return event
          },
        })
        await posthog.ready()
        await posthog.startSessionRecording()
        await settle()
        replay.stopRecording.mockImplementation(async () => {
          nativeRecording = false
        })

        resetOnReport = true
        currentFlags = { 'replay-flag': true, 'other-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(true)
        expect(replay.stopRecording).not.toHaveBeenCalled()
      })

      it('does not start native for the next user when before_send resets during the group flag report', async () => {
        const order: string[] = []
        currentFlags = {}
        currentSessionRecording = v2Config([slowGroup])
        await warmup()
        let armed = false
        posthog = newPostHog({
          ...replayOnlyOptions,
          before_send: (event: any) => {
            if (armed && event?.event === '$feature_flag_called' && event.properties?.$feature_flag === 'replay-flag') {
              armed = false
              order.push('action:' + event.properties?.$feature_flag_response)
              currentFlags = {}
              posthog.reset()
            }
            return event
          },
        })
        await posthog.ready()
        await settle()
        replay.startRecording.mockImplementation(async () => {
          order.push('start')
          nativeRecording = true
        })
        replay.stopRecording.mockImplementation(async () => {
          order.push('stop')
          nativeRecording = false
        })
        armed = true
        currentFlags = { 'replay-flag': true }
        await posthog.reloadFeatureFlagsAsync()
        await settle()
        await wait(200)
        await settle()
        expect(order.slice(order.indexOf('action:true'))).not.toContain('start')
      })

      it('is cleared when the config drops the groups', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))

        currentSessionRecording = { endpoint: '/s/' }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(minimumDurations()).toEqual([5000, null])
      })

      it('reaches native after setup and before the first start', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))

        const [sentAt] = setMinimumDuration.mock.invocationCallOrder
        expect(sentAt).toBeGreaterThan(setup.mock.invocationCallOrder[0])
        expect(sentAt).toBeLessThan(replay.startRecording.mock.invocationCallOrder[0])
      })

      it('is not sent again for an unchanged value', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))

        await posthog.reloadFeatureFlagsAsync()
        await settle()
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(minimumDurations()).toEqual([5000])
      })

      it('is sent again to a new native instance', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))
        await posthog.shutdown()

        setup.mockClear()
        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()

        expect(setup).toHaveBeenCalledTimes(1)
        expect(minimumDurations()).toEqual([5000, 5000])
      })

      it('is lowered only after the recorder stops for an off decision', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))
        expect(nativeRecording).toBe(true)

        currentFlags = { 'replay-flag': false }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(minimumDurations()).toEqual([5000, 0])
        expect(replay.stopRecording.mock.invocationCallOrder[0]).toBeLessThan(
          setMinimumDuration.mock.invocationCallOrder.at(-1)!
        )
      })

      it('is lowered only after the recorder stops for a new-session start that waits on a group', async () => {
        await launch(
          v2Config([
            {
              id: 'g1',
              name: 'Taps',
              sampleRate: 1,
              minDurationMs: 5000,
              conditions: { matchType: 'any', events: [{ name: 'tap' }] },
            },
          ])
        )
        posthog.capture('tap')
        await settle()
        expect(nativeRecording).toBe(true)
        replay.stopRecording.mockClear()

        await posthog.startSessionRecording(false)
        await settle()

        expect(nativeRecording).toBe(false)
        expect(minimumDurations()).toEqual([5000, 0])
        expect(replay.stopRecording.mock.invocationCallOrder[0]).toBeLessThan(
          setMinimumDuration.mock.invocationCallOrder.at(-1)!
        )
      })

      it('does not let a start resumed after its send undo a stop the app made during the send', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(
          v2Config([
            slowGroup,
            {
              id: 'g2',
              name: 'Taps',
              sampleRate: 1,
              minDurationMs: 2000,
              conditions: { matchType: 'any', events: [{ name: 'tap' }] },
            },
          ])
        )
        posthog.capture('tap')
        await settle()
        expect(minimumDurations()).toEqual([5000, 2000])
        await posthog.stopSessionRecording()
        await settle()
        await posthog.reloadFeatureFlagsAsync()
        await settle()
        expect(nativeRecording).toBe(false)

        let release!: () => void
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        setMinimumDuration.mockImplementationOnce(async () => {
          await held
          return true
        })
        const start = posthog.startSessionRecording(false)
        await wait(50)
        expect(minimumDurations()).toEqual([5000, 2000, 5000])
        const stop = posthog.stopSessionRecording()
        release()
        await start
        await stop
        await settle()
        expect(nativeRecording).toBe(false)

        replay.startRecording.mockClear()
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(replay.startRecording).not.toHaveBeenCalled()
        expect(nativeRecording).toBe(false)
      })

      describe('for a recording the app started with replay off', () => {
        const everyone = { id: 'g1', name: 'Everyone', sampleRate: 1, minDurationMs: 60000, conditions: {} }

        const startByApp = async (sessionRecording: any): Promise<void> => {
          currentSessionRecording = sessionRecording
          await warmup()
          setMinimumDuration.mockClear()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await posthog.ready()
          await posthog.startSessionRecording()
          await settle()
          expect(nativeRecording).toBe(true)
        }

        it('lowers to the minimum of a group a later event activates', async () => {
          await startByApp(
            v2Config([
              everyone,
              {
                id: 'g2',
                name: 'Purchase',
                sampleRate: 1,
                minDurationMs: 30000,
                conditions: { matchType: 'any', events: [{ name: 'purchase' }] },
              },
            ])
          )

          posthog.capture('purchase')
          await settle()

          expect(minimumDurations()).toEqual([60000, 30000])
          expect(nativeRecording).toBe(true)
        })

        it('lowers to the minimum of a group a later flags load activates', async () => {
          await startByApp(v2Config([everyone, fastGroup]))

          currentFlags = { 'other-flag': true }
          await posthog.reloadFeatureFlagsAsync()
          await settle()

          expect(minimumDurations()).toEqual([60000, 2000])
          expect(nativeRecording).toBe(true)
        })

        it('lowers to the minimum of a group a flags load activates while the native start is confirming', async () => {
          currentSessionRecording = v2Config([everyone, fastGroup])
          await warmup()
          setMinimumDuration.mockClear()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await posthog.ready()
          await settle()
          replay.startRecording.mockClear()
          let release: () => void = () => {}
          let held = false
          replay.isEnabled.mockImplementation(() => {
            if (held || replay.startRecording.mock.calls.length === 0) {
              return Promise.resolve(nativeRecording)
            }
            held = true
            return new Promise((resolve) => {
              release = () => resolve(nativeRecording)
            })
          })

          const start = posthog.startSessionRecording()
          await waitForExpect(1000, () => expect(held).toBe(true))
          currentFlags = { 'other-flag': true }
          await posthog.reloadFeatureFlagsAsync()
          release()
          await start
          await settle()

          expect(nativeRecording).toBe(true)
          expect(minimumDurations()).toEqual([60000, 2000])
        })

        it('is cleared only once the app stops the recording', async () => {
          await startByApp(v2Config([everyone]))

          await posthog.stopSessionRecording()
          await settle()

          expect(minimumDurations()).toEqual([60000, null])
          expect(replay.stopRecording.mock.invocationCallOrder[0]).toBeLessThan(
            setMinimumDuration.mock.invocationCallOrder.at(-1)!
          )
        })

        it('is kept when the native stop the app asked for fails', async () => {
          await startByApp(v2Config([everyone]))
          replay.stopRecording.mockRejectedValueOnce(new Error('bridge down'))

          await posthog.stopSessionRecording()
          await settle()

          expect(nativeRecording).toBe(true)
          expect(minimumDurations()).toEqual([60000])
        })
      })

      it('is cleared on opt-out', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([slowGroup]))

        await posthog.optOut()
        await settle()

        expect(minimumDurations()).toEqual([5000, null])
      })

      it('is kept on opt-out when the native stop fails', async () => {
        await launch(v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, minDurationMs: 30000, conditions: {} }]))
        expect(nativeRecording).toBe(true)
        replay.stopRecording.mockRejectedValue(new Error('bridge down'))

        await posthog.optOut()
        await settle()

        expect(nativeRecording).toBe(true)
        expect(minimumDurations()).toEqual([30000])
      })

      it('is kept when the native stop for a group turning ineligible fails', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([{ ...slowGroup, minDurationMs: 30000 }]))
        expect(nativeRecording).toBe(true)
        replay.stopRecording.mockRejectedValueOnce(new Error('bridge down'))

        currentFlags = { 'replay-flag': false }
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(true)
        expect(minimumDurations()).toEqual([30000])
      })

      it('is lowered after reset() only once the post-reset evaluation stops the recorder', async () => {
        currentFlags = { 'replay-flag': true }
        await launch(v2Config([{ ...slowGroup, minDurationMs: 30000 }]))
        expect(nativeRecording).toBe(true)
        const recordingAtSend: Array<[number | null, boolean]> = []
        setMinimumDuration.mockImplementation(async (ms) => {
          recordingAtSend.push([ms, nativeRecording])
          return true
        })

        currentFlags = { 'replay-flag': false }
        posthog.reset()
        await settle()
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(false)
        expect(recordingAtSend.filter(([ms, recording]) => recording && (ms === null || ms < 30000))).toEqual([])
        expect(recordingAtSend.map(([ms]) => ms)).toEqual([0])
      })

      // Holds the flags reload reset() starts, so its evaluation can't send a minimum of its own.
      const holdFlagsReload = (): (() => void) => {
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          await gate
          return respond(url)
        })
        return release
      }

      it('is not sent by reset() itself, only by the evaluation after it', async () => {
        const nativeReset = vi.fn(async () => {})
        ;(replay as any).reset = nativeReset
        try {
          currentFlags = { 'replay-flag': true }
          await launch(v2Config([slowGroup]))

          const releaseFlags = holdFlagsReload()
          posthog.reset()
          await waitForNativeChain(posthog)

          expect(nativeReset).toHaveBeenCalled()
          expect(minimumDurations()).toEqual([5000])
          releaseFlags()
        } finally {
          delete (replay as any).reset
        }
      })

      it.each([
        [
          'the plugin',
          () => {
            delete (replay as any).setSessionReplayMinimumDuration
          },
          false,
        ],
        [
          'the native build behind the plugin',
          () => {
            setMinimumDuration.mockResolvedValue(false)
          },
          // Not recorded as sent, so a later evaluation asks again.
          true,
        ],
      ])('is skipped with one warning when %s lacks the method', async (_, removeMethod, askedAgain) => {
        removeMethod()
        currentFlags = { 'replay-flag': true }
        currentSessionRecording = v2Config([slowGroup])
        await warmup()

        posthog = newPostHog(replayOnlyOptions)
        const warn = vi.spyOn((posthog as any)._logger, 'warn')
        const minimumDurationWarnings = (): number =>
          warn.mock.calls.filter(([message]) => String(message).includes('minimum duration')).length
        await posthog.ready()
        await settle()
        setMinimumDuration.mockClear()
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(replay.startRecording).toHaveBeenCalled()
        expect(setMinimumDuration.mock.calls.length > 0).toBe(askedAgain)
        expect(minimumDurationWarnings()).toBe(1)
      })

      it('logs a rejected send, still starts replay, and sends the same minimum on the next evaluation', async () => {
        currentFlags = { 'replay-flag': true }
        currentSessionRecording = v2Config([slowGroup])
        await warmup()
        setMinimumDuration.mockClear()
        setMinimumDuration.mockRejectedValue(new Error('native rejected'))

        posthog = newPostHog(replayOnlyOptions)
        const error = vi.spyOn((posthog as any)._logger, 'error').mockImplementation(() => {})
        await posthog.ready()
        await settle()

        expect(
          error.mock.calls.some(([message]) =>
            String(message).includes('Failed to set the session replay minimum duration')
          )
        ).toBe(true)
        expect(replay.startRecording).toHaveBeenCalled()
        const [[rejectedMs]] = setMinimumDuration.mock.calls
        expect(rejectedMs).toEqual(expect.any(Number))

        setMinimumDuration.mockReset()
        setMinimumDuration.mockResolvedValue(true)
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(setMinimumDuration.mock.calls.map(([ms]) => ms)).toEqual([rejectedMs])
      })
    })

    describe('on a first launch with nothing cached', () => {
      let releaseConfig: () => void

      // Holds every response so the pre-config state can be observed, then delivers the config.
      const holdConfig = (): void => {
        const gate = new Promise<void>((resolve) => {
          releaseConfig = resolve
        })
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          await gate
          return respond(url)
        })
      }

      // Holds the config and the flags separately, to observe the flags round trip that follows the config.
      const holdConfigAndFlags = (): { releaseConfig: () => void; releaseFlags: () => void } => {
        const gates = { releaseConfig: () => {}, releaseFlags: () => {} }
        const configGate = new Promise<void>((resolve) => {
          gates.releaseConfig = resolve
        })
        const flagsGate = new Promise<void>((resolve) => {
          gates.releaseFlags = resolve
        })
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          await (String(url).includes('flags') ? flagsGate : configGate)
          return respond(url)
        })
        return gates
      }

      it.each([
        ['across a reset() in the flags round trip', true],
        ['with no reset()', false],
      ])('records a start still waiting on the first config once the flags load, %s', async (_, resetInRoundTrip) => {
        currentSessionRecording = { endpoint: '/s/' }
        const { releaseConfig: releaseRemoteConfig, releaseFlags } = holdConfigAndFlags()

        posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
        await posthog.ready()
        void posthog.startSessionRecording()
        await settle()
        expect(nativeRecording).toBe(false)

        releaseRemoteConfig()
        await waitForExpect(2000, () =>
          expect(posthog.getPersistedProperty(PostHogPersistedProperty.RemoteConfig)).toBeTruthy()
        )
        await settle()
        expect(nativeRecording).toBe(false)

        if (resetInRoundTrip) {
          posthog.reset()
        }
        releaseFlags()
        await posthog.reloadFeatureFlagsAsync()
        await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
      })

      // Push brings native up before the config, with replay left off until the config decides.
      it.each([
        ['a v1 linked flag', { endpoint: '/s/', linkedFlag: 'replay-flag' }],
        ['v2 trigger groups', v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])],
      ])('preloads native flags for replay the app enabled while waiting on %s', async (_, sessionRecording) => {
        currentSessionRecording = sessionRecording
        currentFlags = { 'replay-flag': true }
        holdConfig()

        posthog = newPostHog()
        await posthog.ready()
        await waitForExpect(2000, () => expect(setup).toHaveBeenCalled())

        expect(replayEnabledAtSetup()).toEqual([false])
        expect(setup.mock.calls[0][1].preloadFeatureFlags).toBe(true)
        releaseConfig()
      })

      it('keeps a push-only native setup from preloading flags when the app leaves replay off', async () => {
        holdConfig()

        posthog = newPostHog({ enableSessionReplay: false })
        await posthog.ready()
        await waitForExpect(2000, () => expect(setup).toHaveBeenCalled())

        expect(setup.mock.calls[0][1].preloadFeatureFlags).toBe(false)
        releaseConfig()
      })

      it('never sets native up to record when the only v2 group is ineligible', async () => {
        currentSessionRecording = v2Config([flagGroup])
        currentFlags = { 'replay-flag': false }
        holdConfig()

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()
        expect(setup).not.toHaveBeenCalled()

        releaseConfig()
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(replayEnabledAtSetup()).not.toContain(true)
        expect(replay.startRecording).not.toHaveBeenCalled()
      })

      it('sets native up with replay off and starts the recorder once for an eligible v2 group', async () => {
        currentSessionRecording = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])
        holdConfig()

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()
        expect(setup).not.toHaveBeenCalled()
        expect(replay.startRecording).not.toHaveBeenCalled()

        releaseConfig()
        await waitForExpect(2000, () => expect(replay.startRecording).toHaveBeenCalledTimes(1))
        await settle()

        expect(replayEnabledAtSetup()).toEqual([false])
        expect(replay.startRecording.mock.calls).toEqual([[true]])
      })

      it('starts native once for a v1 startSessionRecording() made before the config, with replay on', async () => {
        currentSessionRecording = { endpoint: '/s/', linkedFlag: 'replay-flag' }
        currentFlags = { 'replay-flag': true }
        holdConfig()

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        const start = posthog.startSessionRecording()
        await settle()
        expect(setup).not.toHaveBeenCalled()

        releaseConfig()
        await start
        await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
        await settle()

        // The manual start's own resume after setup(); the evaluation behind it must not start it again.
        expect(replayEnabledAtSetup()).toEqual([true])
        expect(replay.startRecording.mock.calls).toEqual([[true]])
      })

      it.each([
        ['v1', { endpoint: '/s/' }],
        ['v2', v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])],
      ])(
        'keeps a %s startSessionRecording() waiting on the config across reset(), with replay off',
        async (_version, sessionRecording) => {
          currentSessionRecording = sessionRecording
          holdConfig()

          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await posthog.ready()
          await posthog.startSessionRecording()
          await settle()
          expect(replay.startRecording).not.toHaveBeenCalled()

          posthog.reset()
          const sessionIdAfterReset = posthog.getSessionId()
          releaseConfig()
          await posthog.reloadFeatureFlagsAsync()

          await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
          // Resumes the session reset() started rather than rotating again.
          expect(replay.startRecording.mock.calls).toEqual([[true]])
          expect(posthog.getSessionId()).toBe(sessionIdAfterReset)
        }
      )

      it.each([
        ['with', true],
        ['without', false],
      ])(
        'keeps a restored v1 recording waiting on the config waiting for its event trigger %s reset()',
        async (_label, doReset) => {
          currentSessionRecording = { endpoint: '/s/', eventTriggers: ['purchase'] }
          holdConfig()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await posthog.ready()
          void posthog.startSessionRecording()
          await settle()
          await posthog.optOut()
          await settle()
          await posthog.optIn()
          await settle()
          if (doReset) {
            posthog.reset()
            await settle()
          }

          releaseConfig()
          await posthog.reloadFeatureFlagsAsync()
          await settle()
          expect(nativeRecording).toBe(false)

          posthog.capture('purchase')
          await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
        }
      )

      it.each([
        ['loaded before the restore', false],
        ['loaded after the restore', true],
      ])(
        'drops a restored v1 recording waiting on its event trigger on reset() when the config %s',
        async (_label, configLoadsAfterRestore) => {
          currentSessionRecording = { endpoint: '/s/', eventTriggers: ['purchase'] }
          holdConfig()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await posthog.ready()
          if (!configLoadsAfterRestore) {
            releaseConfig()
            await posthog.reloadFeatureFlagsAsync()
            await settle()
          }
          void posthog.startSessionRecording()
          await settle()
          await posthog.optOut()
          await settle()
          await posthog.optIn()
          await settle()
          if (configLoadsAfterRestore) {
            releaseConfig()
            await posthog.reloadFeatureFlagsAsync()
            await settle()
          }
          expect(nativeRecording).toBe(false)

          posthog.reset()
          await settle()
          await posthog.reloadFeatureFlagsAsync()
          await settle()
          posthog.capture('purchase')
          await settle()
          await wait(300)

          expect(nativeRecording).toBe(false)
        }
      )

      it.each([
        ['loaded before the restore', false],
        ['loaded after the restore', true],
      ])(
        'records a restored v1 recording waiting on its event trigger without reset() when the config %s',
        async (_label, configLoadsAfterRestore) => {
          currentSessionRecording = { endpoint: '/s/', eventTriggers: ['purchase'] }
          holdConfig()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await posthog.ready()
          if (!configLoadsAfterRestore) {
            releaseConfig()
            await posthog.reloadFeatureFlagsAsync()
            await settle()
          }
          void posthog.startSessionRecording()
          await settle()
          await posthog.optOut()
          await settle()
          await posthog.optIn()
          await settle()
          if (configLoadsAfterRestore) {
            releaseConfig()
            await posthog.reloadFeatureFlagsAsync()
            await settle()
          }
          expect(nativeRecording).toBe(false)

          posthog.capture('purchase')
          await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
        }
      )

      it('keeps a v1 startSessionRecording() made before the config recording under unfired event triggers', async () => {
        currentSessionRecording = { endpoint: '/s/', eventTriggers: ['purchase'] }
        holdConfig()

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        const start = posthog.startSessionRecording()
        await settle()
        expect(setup).not.toHaveBeenCalled()

        releaseConfig()
        await start
        await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
        await posthog.reloadFeatureFlagsAsync()
        await settle()

        expect(nativeRecording).toBe(true)
        expect(replay.stopRecording).not.toHaveBeenCalled()
      })

      it('sets native up with automatic replay only once a v1 config arrives', async () => {
        currentSessionRecording = { endpoint: '/s/' }
        holdConfig()

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()
        expect(setup).not.toHaveBeenCalled()

        releaseConfig()
        await waitForExpect(2000, () => expect(replayEnabledAtSetup()).toEqual([true]))
        expect(replay.startRecording).not.toHaveBeenCalled()
      })

      it('retries a start native refused on the instance push already brought up', async () => {
        currentSessionRecording = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])
        nativeAccepts = false
        holdConfig()

        posthog = newPostHog()
        await posthog.ready()
        await waitForExpect(2000, () => expect(setup).toHaveBeenCalled())

        releaseConfig()
        await waitForExpect(2000, () => expect(replay.startRecording).toHaveBeenCalled())
        await settle()
        expect(nativeRecording).toBe(false)
        expect(setup).toHaveBeenCalledTimes(1)

        const refusedStarts = replay.startRecording.mock.calls.length
        nativeAccepts = true
        await waitForExpect(3000, () => expect(replay.startRecording.mock.calls.length).toBeGreaterThan(refusedStarts))
        expect(nativeRecording).toBe(true)
        expect(setup).toHaveBeenCalledTimes(1)
      })

      it('retries a v1 start native refused on the instance push brought up when no flags load follows', async () => {
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) =>
          url.includes('/config')
            ? { status: 200, json: () => Promise.resolve({ sessionRecording: { endpoint: '/s/' } }) }
            : respond(url)
        )
        nativeAccepts = false
        holdConfig()

        posthog = newPostHog({ preloadFeatureFlags: false })
        await posthog.ready()
        await waitForExpect(2000, () => expect(setup).toHaveBeenCalled())

        releaseConfig()
        await waitForExpect(2000, () => expect(replay.startRecording).toHaveBeenCalled())
        await settle()
        expect(nativeRecording).toBe(false)

        const refusedStarts = replay.startRecording.mock.calls.length
        nativeAccepts = true
        await waitForExpect(3000, () => expect(replay.startRecording.mock.calls.length).toBeGreaterThan(refusedStarts))
        expect(nativeRecording).toBe(true)
        expect(setup).toHaveBeenCalledTimes(1)
      })

      it('retries a failed config load and starts replay once it succeeds', async () => {
        currentSessionRecording = { endpoint: '/s/' }
        let configFails = true
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          if (configFails && (url.includes('/config') || url.includes('/flags'))) {
            throw new Error('offline')
          }
          return respond(url)
        })

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()
        expect(setup).not.toHaveBeenCalled()

        configFails = false
        await waitForExpect(3000, () => expect(replayEnabledAtSetup()).toEqual([true]))
        expect(nativeRecording).toBe(true)
      })

      it('retries a failed config load for a startSessionRecording() made after it failed', async () => {
        currentSessionRecording = { endpoint: '/s/' }
        let configFails = true
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          if (configFails && (url.includes('/config') || url.includes('/flags'))) {
            throw new Error('offline')
          }
          return respond(url)
        })

        posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
        await posthog.ready()
        await settle()
        await posthog.startSessionRecording()
        await settle()
        expect(setup).not.toHaveBeenCalled()

        configFails = false
        await waitForExpect(3000, () => expect(nativeRecording).toBe(true))
      })

      it('gives a startSessionRecording() made after the config load retries ran out a fresh retry budget', async () => {
        currentSessionRecording = { endpoint: '/s/' }
        let offline = true
        const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          if (offline) {
            throw new Error('offline')
          }
          return respond(url)
        })

        vi.useFakeTimers()
        posthog = newPostHog(replayOnlyOptions)
        await vi.advanceTimersByTimeAsync(35_000)
        expect(setup).not.toHaveBeenCalled()

        offline = false
        await posthog.startSessionRecording()
        await vi.advanceTimersByTimeAsync(5_000)

        expect(nativeRecording).toBe(true)
      })

      describe('the config load retry', () => {
        const configLoads = (): number =>
          (window.fetch as any).mock.calls.filter(([url]: [string]) => url.includes('/config')).length

        const launchOffline = async (): Promise<void> => {
          currentSessionRecording = { endpoint: '/s/' }
          ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
            if (url.includes('/config') || url.includes('flags')) {
              throw new Error('offline')
            }
            return { status: 200, json: () => Promise.resolve({ status: 'ok' }) }
          })
          vi.useFakeTimers()
          posthog = newPostHog(replayOnlyOptions)
          await vi.advanceTimersByTimeAsync(10)
          expect(configLoads()).toBe(1)
        }

        it('stops after the bounded delays', async () => {
          await launchOffline()

          await vi.advanceTimersByTimeAsync(120_000)

          expect(configLoads()).toBe(6)
        })

        it('does not schedule a second timer while one is armed', async () => {
          await launchOffline()

          await posthog.startSessionRecording()
          await posthog.startSessionRecording()
          await vi.advanceTimersByTimeAsync(1_000)

          expect(configLoads()).toBe(2)
        })

        it('does not refresh a spent budget when a flags load re-evaluates a start already waiting on the config', async () => {
          // A flags load that carries no replay config leaves it unknown.
          currentSessionRecording = undefined
          const respond = (window.fetch as any).getMockImplementation() as (url: string) => Promise<unknown>
          ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
            if (url.includes('/config')) {
              throw new Error('offline')
            }
            return respond(url)
          })
          vi.useFakeTimers()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false })
          await vi.advanceTimersByTimeAsync(10)
          await posthog.startSessionRecording()
          await vi.advanceTimersByTimeAsync(60_000)
          const spent = configLoads()

          void posthog.reloadFeatureFlags()
          await vi.advanceTimersByTimeAsync(60_000)

          expect(configLoads()).toBe(spent)
        })

        it('does not fire after shutdown', async () => {
          await launchOffline()

          await posthog.shutdown()
          await vi.advanceTimersByTimeAsync(60_000)

          expect(configLoads()).toBe(1)
        })
      })

      it('does not set native up or start it when the config arrives after shutdown', async () => {
        currentSessionRecording = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])
        holdConfig()

        posthog = newPostHog(replayOnlyOptions)
        await posthog.ready()
        await settle()

        const shutdown = posthog.shutdown()
        releaseConfig()
        await shutdown
        await settle()

        expect(setup).not.toHaveBeenCalled()
        expect(replay.startRecording).not.toHaveBeenCalled()
      })

      it('still brings native up for push with replay off before the config arrives', async () => {
        currentSessionRecording = { endpoint: '/s/' }
        holdConfig()

        posthog = newPostHog()
        await posthog.ready()
        await waitForExpect(2000, () => expect(setup).toHaveBeenCalled())

        expect(replayEnabledAtSetup()).toEqual([false])
        expect(nativeRecording).toBe(false)
        releaseConfig()
      })

      describe('a startSessionRecording() made before the config', () => {
        const startBeforeConfig = async (options: Record<string, any> = {}): Promise<void> => {
          holdConfig()
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false, ...options })
          await posthog.ready()
          await posthog.startSessionRecording()
          await settle()
          expect(setup).not.toHaveBeenCalled()
          expect(replay.startRecording).not.toHaveBeenCalled()
        }

        it('starts nothing while every v2 group is pending, and starts once one activates', async () => {
          currentSessionRecording = v2Config([flagGroup])
          currentFlags = { 'replay-flag': false }
          await startBeforeConfig()

          releaseConfig()
          await posthog.reloadFeatureFlagsAsync()
          await settle()
          expect(replayEnabledAtSetup()).not.toContain(true)
          expect(replay.startRecording).not.toHaveBeenCalled()
          expect(nativeRecording).toBe(false)

          currentFlags = { 'replay-flag': true }
          await posthog.reloadFeatureFlagsAsync()
          await settle()
          expect(replay.startRecording).toHaveBeenCalled()
          expect(nativeRecording).toBe(true)
        })

        it('starts once the config brings an eligible v2 group', async () => {
          currentSessionRecording = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])
          await startBeforeConfig()

          releaseConfig()
          await waitForExpect(2000, () => expect(nativeRecording).toBe(true))
          expect(replayEnabledAtSetup()).toEqual([false])
        })

        it('starts once a v1 config arrives', async () => {
          currentSessionRecording = { endpoint: '/s/' }
          await startBeforeConfig()

          releaseConfig()
          await waitForExpect(2000, () => expect(replay.startRecording).toHaveBeenCalled())
          expect(nativeRecording).toBe(true)
        })

        it('starts once a v1 config arrives with replay on', async () => {
          currentSessionRecording = { endpoint: '/s/' }
          await startBeforeConfig({ enableSessionReplay: true })

          releaseConfig()
          await waitForExpect(2000, () => expect(replay.startRecording).toHaveBeenCalled())
          expect(nativeRecording).toBe(true)
        })
      })
    })

    describe('a project that turns replay off', () => {
      let configResponse: any
      let flagsResponse: any
      const everyone = v2Config([{ id: 'g1', name: 'Everyone', sampleRate: 1, conditions: {} }])
      const purchases = v2Config([
        {
          id: 'g1',
          name: 'Purchases',
          sampleRate: 1,
          conditions: { matchType: 'all', events: [{ name: 'purchase' }] },
        },
      ])
      const flagsOff = { featureFlags: {}, sessionRecording: false, quotaLimited: ['recordings'] }

      beforeEach(() => {
        configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
        flagsResponse = { featureFlags: {} }
        ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
          const res = url.includes('/flags')
            ? flagsResponse
            : url.includes('/config')
              ? configResponse
              : { status: 'ok' }
          return { status: 200, json: () => Promise.resolve(res) }
        })
      })

      const startedNative = (): boolean =>
        replayEnabledAtSetup().includes(true) ||
        nativeStart.mock.calls.length + replay.startRecording.mock.calls.length > 0

      const launchWithCache = async (options: Record<string, any>): Promise<void> => {
        const w = newPostHog({ ...replayOnlyOptions, ...options })
        await w.ready()
        await wait(100)
        await w.shutdown()
        setup.mockClear()
        replay.startRecording.mockClear()
        replay.stopRecording.mockClear()
        nativeRecording = false
        posthog = newPostHog({ ...replayOnlyOptions, ...options })
        await posthog.ready()
        await settle()
      }

      describe('from /flags only', () => {
        it('does not start a v2 project whose /config groups sample out', async () => {
          configResponse = {
            hasFeatureFlags: true,
            sessionRecording: v2Config([{ id: 'g1', name: 'Zero', sampleRate: 0, conditions: {} }]),
          }
          flagsResponse = flagsOff

          posthog = newPostHog(replayOnlyOptions)
          await posthog.ready()
          await settle()

          expect(startedNative()).toBe(false)
          expect(
            posthog.getPersistedProperty<{ sessionRecording?: unknown }>(PostHogPersistedProperty.RemoteConfig)
              ?.sessionRecording
          ).toBe(false)
        })

        it('does not start a v1 project whose /config has event triggers', async () => {
          configResponse = { hasFeatureFlags: true, sessionRecording: { endpoint: '/s/', eventTriggers: ['x'] } }
          flagsResponse = flagsOff

          posthog = newPostHog(replayOnlyOptions)
          await posthog.ready()
          await settle()

          expect(startedNative()).toBe(false)
        })

        it.each([
          ['v2', everyone],
          ['v1', { endpoint: '/s/' }],
        ])('stops an active %s recorder', async (_, sessionRecording) => {
          configResponse = { hasFeatureFlags: true, sessionRecording }
          await launchWithCache({})
          expect(nativeRecording).toBe(true)

          flagsResponse = flagsOff
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(replay.stopRecording).toHaveBeenCalled()
          expect(nativeRecording).toBe(false)
        })
      })

      describe('with a manual start', () => {
        it.each([true, false])(
          'does not start one made before a first /config that turns replay off, with enableSessionReplay %s',
          async (enableSessionReplay) => {
            configResponse = { hasFeatureFlags: true, sessionRecording: false }
            posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay, preloadFeatureFlags: false })

            const start = posthog.startSessionRecording()
            await posthog.ready()
            await start
            await settle()

            expect(startedNative()).toBe(false)
          }
        )

        it('starts a held one once /config turns replay back on', async () => {
          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          posthog = newPostHog({ ...replayOnlyOptions, enableSessionReplay: false, preloadFeatureFlags: false })
          await posthog.ready()
          await settle()
          await posthog.startSessionRecording()
          await settle()
          expect(startedNative()).toBe(false)

          configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(nativeRecording).toBe(true)
        })

        it('does not start one its v2 groups hold when /config turns replay off', async () => {
          configResponse = { hasFeatureFlags: true, sessionRecording: purchases }
          await launchWithCache({ enableSessionReplay: false })
          await posthog.startSessionRecording()
          await settle()
          expect(startedNative()).toBe(false)

          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(startedNative()).toBe(false)
        })

        it('stops an active one when /config turns replay off with replay and flags preload off', async () => {
          await launchWithCache({ enableSessionReplay: false, preloadFeatureFlags: false })
          await posthog.startSessionRecording()
          await settle()
          expect(nativeRecording).toBe(true)

          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(replay.stopRecording).toHaveBeenCalled()
          expect(nativeRecording).toBe(false)
        })

        it('resumes a stopped one once /config turns replay back on', async () => {
          await launchWithCache({ enableSessionReplay: false, preloadFeatureFlags: false })
          await posthog.startSessionRecording()
          await settle()
          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()
          expect(nativeRecording).toBe(false)

          configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(nativeRecording).toBe(true)
        })

        it('stops an active v1 one with replay off when a /flags reload turns replay off', async () => {
          configResponse = { hasFeatureFlags: true, sessionRecording: { endpoint: '/s/' } }
          await launchWithCache({ enableSessionReplay: false })
          await posthog.startSessionRecording()
          await settle()
          expect(nativeRecording).toBe(true)

          flagsResponse = { featureFlags: {}, sessionRecording: false }
          await posthog.reloadFeatureFlagsAsync()
          await settle()

          expect(replay.stopRecording).toHaveBeenCalled()
          expect(nativeRecording).toBe(false)
        })

        it('stops an active v1 override with replay on when /config turns replay off', async () => {
          configResponse = { hasFeatureFlags: true, sessionRecording: { endpoint: '/s/', linkedFlag: 'replay-flag' } }
          flagsResponse = { featureFlags: { 'replay-flag': false } }
          await launchWithCache({})
          expect(nativeRecording).toBe(false)
          await posthog.startSessionRecording()
          await settle()
          expect(nativeRecording).toBe(true)

          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()
          expect(nativeRecording).toBe(false)

          configResponse = { hasFeatureFlags: true, sessionRecording: { endpoint: '/s/', linkedFlag: 'replay-flag' } }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(nativeRecording).toBe(true)
        })

        it('retries a failed native stop on the next flags load, then resumes it once /config turns replay back on', async () => {
          await launchWithCache({ enableSessionReplay: false, preloadFeatureFlags: false })
          await posthog.startSessionRecording()
          await settle()
          replay.stopRecording.mockRejectedValueOnce(new Error('bridge down'))

          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()
          expect(replay.stopRecording).toHaveBeenCalledTimes(1)
          expect(nativeRecording).toBe(true)

          await posthog.reloadFeatureFlagsAsync()
          await settle()
          expect(replay.stopRecording).toHaveBeenCalledTimes(2)
          expect(nativeRecording).toBe(false)

          configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(nativeRecording).toBe(true)
        })

        it.each([
          ['stopSessionRecording()', (client: PostHog) => client.stopSessionRecording()],
          ['optOut()', (client: PostHog) => client.optOut()],
        ])(
          'does not resume one the app ends with %s while the native stop for the project switch runs',
          async (_, endRecording) => {
            await launchWithCache({ enableSessionReplay: false, preloadFeatureFlags: false })
            await posthog.startSessionRecording()
            await settle()
            let releaseStop!: () => void
            const stopGate = new Promise<void>((resolve) => (releaseStop = resolve))
            replay.stopRecording.mockImplementationOnce(async () => {
              await stopGate
              nativeRecording = false
            })

            configResponse = { hasFeatureFlags: true, sessionRecording: false }
            const reload = posthog.reloadRemoteConfigAsync()
            await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))
            const ended = endRecording(posthog)
            releaseStop()
            await reload
            await ended
            await settle()
            replay.startRecording.mockClear()
            setup.mockClear()

            configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
            await posthog.reloadRemoteConfigAsync()
            await settle()

            expect(startedNative()).toBe(false)
            expect(nativeRecording).toBe(false)
          }
        )

        it('holds nothing for one the app ended with optOut() before /config turns replay off', async () => {
          await launchWithCache({ enableSessionReplay: false, preloadFeatureFlags: false })
          await posthog.startSessionRecording()
          await settle()
          await posthog.optOut()
          await settle()
          replay.startRecording.mockClear()
          setup.mockClear()

          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()
          configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect((posthog as any)._manualRecordingStartRequest).toBeUndefined()
          expect(startedNative()).toBe(false)
        })

        it('starts one its v2 groups held once /config turns replay off and then back on with an eligible group', async () => {
          configResponse = { hasFeatureFlags: true, sessionRecording: purchases }
          await launchWithCache({ enableSessionReplay: false, preloadFeatureFlags: false })
          await posthog.startSessionRecording()
          await settle()
          expect((posthog as any)._manualRecordingStartRequest?.heldByGroups).toBe(true)

          configResponse = { hasFeatureFlags: true, sessionRecording: false }
          await posthog.reloadRemoteConfigAsync()
          await settle()
          expect((posthog as any)._manualRecordingStartRequest?.heldByGroups).toBe(false)

          configResponse = { hasFeatureFlags: true, sessionRecording: everyone }
          await posthog.reloadRemoteConfigAsync()
          await settle()

          expect(nativeRecording).toBe(true)
        })
      })
    })

    it('does not restart native from the old client timer after a replacement client stops recording', async () => {
      currentSessionRecording = v2Config([flagGroup])
      currentFlags = { 'replay-flag': false }
      await warmup()
      replay.startRecording.mockClear()

      const first = newPostHog(replayOnlyOptions)
      let second: PostHog | undefined
      try {
        await first.ready()
        await settle()

        vi.useFakeTimers()
        nativeAccepts = false
        currentFlags = { 'replay-flag': true }
        await first.reloadFeatureFlagsAsync()
        await vi.advanceTimersByTimeAsync(0)
        expect(replay.startRecording).toHaveBeenCalledTimes(1)

        second = newPostHog(replayOnlyOptions)
        await second.ready()
        await vi.advanceTimersByTimeAsync(100)
        await second.stopSessionRecording()
        await vi.advanceTimersByTimeAsync(100)
        replay.startRecording.mockClear()
        nativeAccepts = true

        await vi.advanceTimersByTimeAsync(130000)
        expect(replay.startRecording).not.toHaveBeenCalled()
        expect(nativeRecording).toBe(false)
      } finally {
        vi.useRealTimers()
        await first.shutdown()
        posthog = second ?? first
      }
    })
  })
})
