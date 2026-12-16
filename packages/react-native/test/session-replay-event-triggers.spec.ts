import { PostHog, PostHogCustomStorage, PostHogPersistedProperty } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { Linking, AppState } from 'react-native'
import { waitForExpect, wait } from './test-utils'

// Mock the native plugin bridge so we can assert which native calls happen.
vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: undefined,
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

const replay = OptionalReactNativePlugin as unknown as {
  setup: vi.Mock
  startSession: vi.Mock
  endSession: vi.Mock
  isEnabled: vi.Mock
  identify: vi.Mock
  startRecording: vi.Mock
  stopRecording: vi.Mock
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

// Push is on by default and would set up the native plugin before replay starts, so it's
// off here: setup() then runs only when replay starts recording.
const pushOff = { capturePushNotificationSubscriptions: false, capturePushNotificationOpened: false }

describe('PostHog RN session replay event triggers', () => {
  vi.useRealTimers()

  let posthog: PostHog
  let cache: any = {}
  let mockStorage: PostHogCustomStorage

  // Controls what the mocked /flags response returns.
  let currentFlags: Record<string, any> = {}
  let currentSessionRecording: any = {}

  beforeEach(() => {
    replay.setup.mockClear()
    replay.startSession.mockClear()
    replay.endSession.mockClear()
    replay.startRecording.mockClear()
    replay.stopRecording.mockClear()
    replay.identify.mockClear()
    replay.isEnabled.mockClear()
    replay.isEnabled.mockImplementation(async () => false)
    replay.setup.mockImplementation(async () => {})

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
    // Push is off, so setup() only runs to start replay: every call must enable it.
    for (const [, , pluginConfig] of replay.setup.mock.calls) {
      expect(pluginConfig.sessionReplay.enabled).toBe(true)
    }
    await posthog.shutdown()
  })

  const newPostHog = (): PostHog =>
    new PostHog('test-token', {
      ...pushOff,
      customStorage: mockStorage,
      enableSessionReplay: true,
      flushInterval: 0,
    })

  // First launch caches the recording config (incl. eventTriggers) so the *next* launch evaluates
  // the trigger gate at bootstrap. Mirrors the warm-start pattern used by the linked-flag tests —
  // a cold first launch waits for the remote config before it evaluates any replay gate.
  const warmup = async (): Promise<void> => {
    const w = newPostHog()
    await w.ready()
    await w.reloadFeatureFlagsAsync()
    await wait(50)
    await w.shutdown()
    replay.setup.mockClear()
    replay.startRecording.mockClear()
    replay.stopRecording.mockClear()
  }

  describe('when the remote config request fails at startup', () => {
    const failRemoteConfig = (): void => {
      const fetch = (globalThis as any).window.fetch
      ;(globalThis as any).window.fetch = vi.fn(async (url: string) =>
        url.includes('/config?') || url.endsWith('/config')
          ? { status: 503, json: () => Promise.resolve({}) }
          : fetch(url)
      )
    }

    it('loads feature flags and keeps the cached surveys', async () => {
      await warmup()
      const w = newPostHog()
      await w.ready()
      await wait(50)
      w.setPersistedProperty(PostHogPersistedProperty.Surveys, [{ id: 'survey-1' }])
      await wait(50)
      await w.shutdown()
      expect(JSON.stringify(cache)).toContain('survey-1')

      currentFlags = { 'new-flag': true }
      failRemoteConfig()
      posthog = newPostHog()
      await posthog.ready()

      await waitForExpect(2000, () => expect(posthog.getFeatureFlag('new-flag')).toBe(true))
      expect(posthog.getPersistedProperty(PostHogPersistedProperty.Surveys)).toEqual([{ id: 'survey-1' }])
    })

    it('keeps replay off when the flags response disables session recording', async () => {
      currentSessionRecording = { eventTriggers: ['checkout'], endpoint: '/s/' }
      await warmup()

      currentFlags = { 'new-flag': true }
      currentSessionRecording = false
      failRemoteConfig()
      posthog = newPostHog()
      await posthog.ready()
      await waitForExpect(2000, () => expect(posthog.getFeatureFlag('new-flag')).toBe(true))
      await wait(50)

      expect(replay.setup).not.toHaveBeenCalled()
      expect(replay.startRecording).not.toHaveBeenCalled()
    })
  })

  it('does not start recording until a matching event is captured', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    // Trigger configured but not fired -> no native recording.
    expect(replay.setup).not.toHaveBeenCalled()

    // A non-matching event does not activate.
    posthog.capture('some_other_event')
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()

    // The matching event activates recording for the session.
    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
  })

  it('activation persists for the rest of the session across flag reloads', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
    replay.isEnabled.mockImplementation(async () => true)

    // Re-evaluating within the same session keeps recording active: no stop, no second init.
    await posthog.reloadFeatureFlagsAsync()
    await wait(50)
    expect(replay.stopRecording).not.toHaveBeenCalled()
    expect(replay.setup).toHaveBeenCalledTimes(1)
  })

  it('matches a $screen event against an event trigger', async () => {
    currentSessionRecording = { eventTriggers: ['$screen'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()

    await posthog.screen('Home')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
  })

  it('AND-combines with the linked flag: a fired trigger does not record while the flag is off', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': false }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    // Trigger fires but the linked flag is off -> AND fails -> no recording.
    posthog.capture('$pageview')
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()

    // Linked flag turns on; the trigger is still activated for this session -> recording starts.
    currentFlags = { 'replay-flag': true }
    await posthog.reloadFeatureFlagsAsync()
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
  })

  it('re-arms on session rotation: recording stops and needs a fresh matching event', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    // Activate recording for the first session.
    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
    replay.isEnabled.mockImplementation(async () => true)

    // Force the session to expire, then rotate it. The previous activation no longer matches the
    // new session id, so recording must pause until a fresh matching event fires.
    posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 31 * 60 * 1000)
    posthog.getSessionId()
    await waitForExpect(2000, () => expect(replay.stopRecording).toHaveBeenCalledTimes(1))

    // A fresh matching event in the new session re-activates recording (resume, not re-init).
    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.startRecording).toHaveBeenCalledTimes(1))
    expect(replay.setup).toHaveBeenCalledTimes(1)
  })

  it('clears trigger activation on reset() so a new user does not inherit it, then re-arms', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    // User A activates the trigger for their session.
    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
    const activatedSession = posthog.getPersistedProperty(
      PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession
    )
    expect(activatedSession).toBeTruthy()

    // Logout / identity change. The activation is user-session state, not project config, so it must
    // be cleared — user B must not inherit user A's activation.
    posthog.reset()
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession)).toBeFalsy()

    // User B still re-arms normally: a fresh matching event activates for the new session.
    replay.isEnabled.mockImplementation(async () => true)
    posthog.capture('$pageview')
    await waitForExpect(2000, () => {
      const reArmed = posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession)
      expect(reArmed).toBeTruthy()
      expect(reArmed).not.toBe(activatedSession)
    })
  })

  it('activates on any of several configured triggers and ignores non-string entries', async () => {
    // Mixed-type array: only the string entries should arm. A malformed entry must not throw or match.
    currentSessionRecording = { eventTriggers: ['$pageview', 42, null, '$screen'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()

    // The second configured string trigger activates recording.
    await posthog.screen('Home')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
  })

  it('treats a non-array eventTriggers config as no triggers (records normally)', async () => {
    // Malformed remote config (object instead of array) must not arm triggers nor block recording.
    currentSessionRecording = { eventTriggers: { not: 'an array' }, endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    // No triggers configured -> replay records without waiting for a matching event.
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
  })

  it('does not activate when before_send drops the matching event', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = new PostHog('test-token', {
      ...pushOff,
      customStorage: mockStorage,
      enableSessionReplay: true,
      flushInterval: 0,
      // Drop the trigger event before it is enqueued.
      before_send: (event) => (event?.event === '$pageview' ? null : event),
    })
    await posthog.ready()
    await wait(50)

    // The matching event is dropped by before_send -> processBeforeEnqueue returns null -> no activation.
    posthog.capture('$pageview')
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()
  })

  it('does not arm event triggers when session replay is disabled locally', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    posthog = new PostHog('test-token', {
      ...pushOff,
      customStorage: mockStorage,
      enableSessionReplay: false,
      flushInterval: 0,
    })
    await posthog.ready()
    await posthog.reloadFeatureFlagsAsync()
    await wait(50)

    posthog.capture('$pageview')
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()
    expect(replay.startRecording).not.toHaveBeenCalled()
  })

  it('pins the persisted-property key (renaming it would orphan activation across app upgrades)', () => {
    // This literal is the on-disk storage key for trigger activation. Changing it silently strands
    // every existing user's persisted activation on upgrade, so the value is part of the contract.
    expect(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession).toBe(
      'session_replay_event_trigger_activated_session'
    )
  })

  it('disarms when a later flag reload drops eventTriggers from config and records normally', async () => {
    // Launch 1 arms a trigger so recording is gated off (no matching event fired).
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    expect(replay.setup).not.toHaveBeenCalled()

    // Server removes eventTriggers. The in-memory armed list must clear so the gate no longer
    // blocks: replay should now record without waiting for a matching event.
    currentSessionRecording = { endpoint: '/s/' }
    await posthog.reloadFeatureFlagsAsync()
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))

    // And a previously-configured trigger name is now inert (does not re-gate or re-activate).
    posthog.capture('$pageview')
    await wait(50)
    expect(replay.setup).toHaveBeenCalledTimes(1)
  })

  it('is idempotent when the matching event is captured again while already recording', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
    replay.isEnabled.mockImplementation(async () => true)

    // Re-firing the same trigger within the active session must not re-init or re-resume recording.
    posthog.capture('$pageview')
    posthog.capture('$pageview')
    await wait(50)
    expect(replay.setup).toHaveBeenCalledTimes(1)
    expect(replay.startRecording).not.toHaveBeenCalled()
    expect(replay.stopRecording).not.toHaveBeenCalled()
  })

  it('retries the native start on a later matching event when the first start failed', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)

    // First native start fails transiently (e.g. bridge hiccup), then succeeds on the next attempt.
    replay.setup.mockImplementationOnce(async () => {
      throw new Error('native start failed')
    })

    // The matching event activates the session, but the native start fails -> not recording yet.
    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(1))
    // Activation is persisted even though recording did not start.
    expect(
      posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession)
    ).toBeTruthy()

    // A second matching event in the same session re-kicks the native start instead of staying stuck.
    posthog.capture('$pageview')
    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalledTimes(2))
  })

  it('starts replay for a new SDK session when a matching event carries its own $session_id after expiry', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    posthog = newPostHog()
    await posthog.ready()
    await wait(50)
    const expiredSessionId = posthog.getSessionId()
    posthog.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 2 * 60 * 60 * 1000)
    replay.setup.mockClear()

    posthog.capture('$pageview', { $session_id: 'caller-session' })

    await waitForExpect(2000, () => expect(replay.setup).toHaveBeenCalled())
    await wait(200)
    const sessionId = posthog.getPersistedProperty(PostHogPersistedProperty.SessionId)
    expect(sessionId).not.toBe(expiredSessionId)
    expect(posthog.getPersistedProperty(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession)).toBe(
      sessionId
    )
  })
})
