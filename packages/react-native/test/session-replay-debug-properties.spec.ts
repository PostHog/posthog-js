import { PostHog, PostHogCustomStorage, PostHogPersistedProperty } from '../src'
import { OptionalReactNativePlugin } from '../src/optional/OptionalPlugin'
import { Linking, AppState, Platform } from 'react-native'
import {
  wait,
  waitForExpect,
  waitForNativeChain,
  waitForNativePluginEvaluation,
  waitForRemoteConfig,
} from './test-utils'

// The native plugin bridge. The getter lets a test remove the plugin altogether to model an app without it installed.
let nativeRecording = false
// The native replay debug map returned by `getSessionReplayDebugProperties`; mutable so a
// test can shape it, reset to `{}` (no integration) between tests.
let nativeDebugMap: Record<string, any> = {}

const modules = vi.hoisted(() => ({ plugin: undefined as any }))

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: '2.9.3',
  OptionalReactNativePluginRejected: false,
  get OptionalReactNativePlugin() {
    return modules.plugin
  },
}))

const pluginMock = {
  setup: vi.fn(async () => {}),
  startSession: vi.fn(async () => {}),
  endSession: vi.fn(async () => {}),
  isEnabled: vi.fn(async () => nativeRecording),
  identify: vi.fn(async () => {}),
  startRecording: vi.fn(async () => {}),
  stopRecording: vi.fn(async () => {}),
  getSessionReplayDebugProperties: vi.fn(async () => nativeDebugMap),
  setOptOut: vi.fn(async () => {}),
  reset: vi.fn(async () => {}),
}

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn()

type CapturedEvent = { event: string; properties: Record<string, any>; timestamp?: string }

const OPTIONAL_KEYS = [
  '$sdk_debug_session_start',
  '$sdk_debug_replay_capture_mode',
  '$sdk_debug_replay_flush_hold_reason',
  '$sdk_debug_replay_pending_trigger_conditions',
]
const REQUIRED_KEYS = [
  '$recording_status',
  '$sdk_debug_replay_event_trigger_status',
  '$sdk_debug_replay_linked_flag_trigger_status',
  '$sdk_debug_replay_internal_buffer_length',
]
const REMOVED_KEYS = ['$sdk_debug_current_session_duration', '$sdk_debug_replay_throttle_delay_ms']
const DEBUG_KEYS = [
  ...REQUIRED_KEYS,
  ...OPTIONAL_KEYS,
  '$sdk_debug_pending_queue_size',
  '$sdk_debug_error_capturing_properties',
]
const WINDOW_MS = 30_000

const debugKeysOf = (properties: Record<string, any>): string[] =>
  Object.keys(properties).filter(
    (key) => (key === '$recording_status' || key.startsWith('$sdk_debug_')) && properties[key] !== undefined
  )

const bundleKeysOf = (properties: Record<string, any>): string[] =>
  OPTIONAL_KEYS.filter((key) => properties[key] !== undefined)

const advanceClock = (ms: number): void => {
  vi.setSystemTime(Date.now() + ms)
}

describe('PostHog RN session replay debug properties', () => {
  vi.useRealTimers()

  let posthog: PostHog | undefined
  let cache: Record<string, any> = {}
  let mockStorage: PostHogCustomStorage
  let currentFlags: Record<string, any> = {}
  let currentFlagDetails: Record<string, any> | undefined
  let currentSessionRecording: any = { endpoint: '/s/' }
  let currentRemoteConfig: Record<string, any> | undefined
  let minimalFlagCalledEvents = false
  let minimalFlagCalledEventsKeep: string[] | undefined

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    modules.plugin = pluginMock
    nativeRecording = false
    Platform.OS = 'ios'
    for (const fn of Object.values(pluginMock)) {
      fn.mockClear()
    }
    pluginMock.isEnabled.mockImplementation(async () => nativeRecording)
    pluginMock.setup.mockImplementation(async (_sessionId: string, _sdkOptions: unknown, pluginConfig: any) => {
      if (pluginConfig?.sessionReplay?.enabled) {
        nativeRecording = true
      }
    })
    pluginMock.startRecording.mockImplementation(async () => {
      nativeRecording = true
    })
    pluginMock.stopRecording.mockImplementation(async () => {
      nativeRecording = false
    })
    nativeDebugMap = {}
    // `mockReset` (not `mockClear`), so a `mockImplementationOnce` a test queued but the SDK
    // never consumed (e.g. because a refresh site no-op'd) can't leak into the next test.
    pluginMock.getSessionReplayDebugProperties.mockReset()
    pluginMock.getSessionReplayDebugProperties.mockImplementation(async () => nativeDebugMap)

    currentFlags = {}
    currentFlagDetails = undefined
    currentSessionRecording = { endpoint: '/s/' }
    currentRemoteConfig = undefined
    minimalFlagCalledEvents = false
    minimalFlagCalledEventsKeep = undefined
    ;(globalThis as any).window.fetch = vi.fn(async (url: string) => {
      let res: any = { status: 'ok' }
      if (url.includes('/config') && currentRemoteConfig) {
        res = currentRemoteConfig
      } else if (url.includes('flags')) {
        res = {
          featureFlags: currentFlags,
          ...(currentFlagDetails ? { flags: currentFlagDetails } : {}),
          sessionRecording: currentSessionRecording,
          minimalFlagCalledEvents,
          ...(minimalFlagCalledEventsKeep ? { minimalFlagCalledEventsKeep } : {}),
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
    await posthog?.shutdown()
    posthog = undefined
    Platform.OS = 'ios'
    vi.useRealTimers()
  })

  const newPostHog = (options: Record<string, unknown> = {}): PostHog => {
    const client = new PostHog('test-token', {
      customStorage: mockStorage,
      enableSessionReplay: false,
      flushInterval: 0,
      flushAt: 100,
      captureAppLifecycleEvents: false,
      ...options,
    })
    posthog = client
    return client
  }

  const readyClient = async (options: Record<string, unknown> = {}): Promise<PostHog> => {
    // A first launch waits for the remote config before it starts replay, so cache one first.
    if (options.enableSessionReplay) {
      await warmup()
    }
    const client = newPostHog(options)
    await client.ready()
    // A manual start waits for it too.
    await waitForRemoteConfig(client)
    // The /flags response can land after the remote config, and its reload re-reads native.
    await waitForExpect(2000, () => expect(client.getAllFeatureFlags()).toBeDefined())
    await waitForNativePluginEvaluation(client)
    await waitForNativeChain(client)
    return client
  }

  const observe = (client: PostHog): CapturedEvent[] => {
    const seen: CapturedEvent[] = []
    client.on('capture', (message: any) => seen.push(message))
    return seen
  }

  const captureOne = (client: PostHog, event = 'custom event', properties?: Record<string, any>): CapturedEvent => {
    const seen = observe(client)
    client.capture(event, properties)
    expect(seen).toHaveLength(1)
    return seen[0]
  }

  const reloadAndSettle = async (client: PostHog): Promise<void> => {
    await client.reloadFeatureFlagsAsync()
    await waitForNativePluginEvaluation(client)
    await waitForNativeChain(client)
  }

  // Caches the remote replay config so the next launch evaluates its gates at startup instead
  // of waiting for /flags to return.
  const warmup = async (): Promise<void> => {
    const w = newPostHog({ enableSessionReplay: true })
    await w.ready()
    await w.reloadFeatureFlagsAsync()
    await waitForNativePluginEvaluation(w)
    await w.shutdown()
    nativeRecording = false
    pluginMock.setup.mockClear()
  }

  it('Custom event carries debug properties', async () => {
    const client = await readyClient()
    const { properties } = captureOne(client)
    expect(properties.$recording_status).toBe('disabled')
  })

  it('A custom event carries the required keys and queue depth but none of the optional bundle', async () => {
    nativeDebugMap = {
      $recording_status: 'buffering',
      $sdk_debug_replay_flush_hold_reason: 'awaiting_remote_config',
      $sdk_debug_replay_internal_buffer_length: 2,
    }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)

    const { properties } = captureOne(client)
    expect(properties.$recording_status).toBe('buffering')
    expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_disabled')
    expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_disabled')
    expect(properties.$sdk_debug_replay_internal_buffer_length).toBe(2)
    expect(properties.$sdk_debug_pending_queue_size).toBeUndefined()
    expect(bundleKeysOf(properties)).toEqual([])
  })

  it('Snapshot event carries none of the debug properties when nothing was dropped', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client, '$snapshot', { $snapshot_data: [] })
    expect(debugKeysOf(properties)).toEqual([])
    expect(captureOne(client, '$screen').properties.$sdk_debug_session_start).toBeDefined()
  })

  it.each([
    ['strips debug properties', true, undefined, [], 0],
    ['made minimal by a keep list strips debug properties', false, ['$app_version'], [], 0],
    ['keeps a listed debug property', false, ['$app_version', '$recording_status'], ['$recording_status'], 1],
  ])('Minimal feature-flag-called event %s', async (_, gate, keep, expectedKeys, debugPropertyReads) => {
    minimalFlagCalledEvents = gate
    minimalFlagCalledEventsKeep = keep
    currentFlags = { 'plain-flag': true }
    currentFlagDetails = {
      'plain-flag': { key: 'plain-flag', enabled: true, metadata: { id: 1, version: 1, has_experiment: false } },
    }
    const client = await readyClient()
    await client.reloadFeatureFlagsAsync()

    const seen = observe(client)
    const readDebugProperties = vi.spyOn(client as any, '_sessionReplayDebugProperties')
    client.getFeatureFlag('plain-flag')
    const flagCalled = seen.find((e) => e.event === '$feature_flag_called')
    expect(flagCalled).toBeDefined()
    expect(debugKeysOf(flagCalled!.properties)).toEqual(expectedKeys)
    expect(readDebugProperties).toHaveBeenCalledTimes(debugPropertyReads)
  })

  it('Full feature-flag-called event carries debug properties', async () => {
    minimalFlagCalledEvents = true
    currentFlags = { 'experiment-flag': 'test' }
    currentFlagDetails = {
      'experiment-flag': {
        key: 'experiment-flag',
        enabled: true,
        variant: 'test',
        metadata: { id: 2, version: 1, has_experiment: true },
      },
    }
    const client = await readyClient()
    await client.reloadFeatureFlagsAsync()

    const seen = observe(client)
    client.getFeatureFlag('experiment-flag')
    const flagCalled = seen.find((e) => e.event === '$feature_flag_called')
    expect(flagCalled?.properties.$recording_status).toBe('disabled')
  })

  it('A full-envelope feature-flag-called event carries the required keys only and does not start the window', async () => {
    minimalFlagCalledEvents = true
    currentFlags = { 'experiment-flag': 'test' }
    currentFlagDetails = {
      'experiment-flag': {
        key: 'experiment-flag',
        enabled: true,
        variant: 'test',
        metadata: { id: 2, version: 1, has_experiment: true },
      },
    }
    nativeDebugMap = { $recording_status: 'disabled' }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    await client.reloadFeatureFlagsAsync()

    const seen = observe(client)
    client.getFeatureFlag('experiment-flag')
    const flagCalled = seen.find((e) => e.event === '$feature_flag_called')
    expect(flagCalled?.properties.$recording_status).toBe('disabled')
    expect(bundleKeysOf(flagCalled!.properties)).toEqual([])

    expect(bundleKeysOf(captureOne(client, '$screen').properties)).toContain('$sdk_debug_session_start')
  })

  it('Replay not configured reports disabled', async () => {
    const client = await readyClient({ enableSessionReplay: undefined })
    expect(captureOne(client).properties.$recording_status).toBe('disabled')
  })

  it('Neither holding nor disabled reports active', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    expect(captureOne(client).properties.$recording_status).toBe('active')
  })

  it('Session and queue keys are present when a session exists (mobile)', async () => {
    const client = await readyClient({ flushAt: 1, enableSessionReplay: true })
    client.capture('first')
    const { properties } = captureOne(client, '$screen')
    const start = client.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)

    expect(properties.$sdk_debug_session_start).toBe(start)
    expect(Number.isInteger(properties.$sdk_debug_session_start)).toBe(true)
    expect(properties.$sdk_debug_pending_queue_size).toBe(1)
    expect(properties).not.toHaveProperty('$sdk_debug_retry_queue_size')
    for (const key of REMOVED_KEYS) {
      expect(properties).not.toHaveProperty(key)
    }
  })

  it('No session start key without session replay', async () => {
    const client = await readyClient({ enableSessionReplay: false })
    const { properties } = captureOne(client, '$screen')
    expect(properties.$sdk_debug_session_start).toBeUndefined()
    expect(properties.$recording_status).toBe('disabled')
    expect(properties.$sdk_debug_pending_queue_size).toBeUndefined()
  })

  it('Session keys follow a caller-supplied session id (mobile)', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client, '$screen', { $session_id: '0190a0a0-0000-7000-8000-000000000000' })
    expect(properties.$session_id).toBe('0190a0a0-0000-7000-8000-000000000000')
    expect(properties.$sdk_debug_session_start).toBe(0x0190a0a00000)
  })

  it('Session start is left off for a caller-supplied session id that is not a UUIDv7 (mobile)', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client, '$screen', { $session_id: 'caller-session' })
    expect(properties.$session_id).toBe('caller-session')
    expect(properties.$sdk_debug_session_start).toBeUndefined()
  })

  it('session keys describe the rotated session when the previous one expired during capture', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const previousSessionId = client.getSessionId()
    const previousStart = client.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)!
    // Push the last activity past the expiry so the capture itself rotates the session.
    client.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 3600 * 1000)

    const { properties } = captureOne(client, '$screen')
    const newStart = client.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)!
    expect(properties.$session_id).not.toBe(previousSessionId)
    expect(properties.$session_id).toBe(client.getPersistedProperty(PostHogPersistedProperty.SessionId))
    expect(newStart).toBeGreaterThanOrEqual(previousStart)
    expect(properties.$sdk_debug_session_start).toBe(newStart)
  })

  it('Linked-flag trigger status reflects current state on every capture', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': false }
    await warmup()

    const client = await readyClient({ enableSessionReplay: true })
    const sessionId = client.getSessionId()
    const pending = captureOne(client, '$screen').properties
    expect(pending.$recording_status).toBe('disabled')
    expect(pending.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_pending')
    expect(pending.$sdk_debug_replay_pending_trigger_conditions).toEqual(['linked_flag'])

    currentFlags = { 'replay-flag': true }
    await client.reloadFeatureFlagsAsync()
    await waitForNativePluginEvaluation(client)

    const activated = captureOne(client).properties
    expect(activated.$session_id).toBe(sessionId)
    expect(activated.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_activated')
    expect(activated.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
    expect(activated.$recording_status).toBe('active')
  })

  it('Event trigger status reflects current state on every capture', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    const client = await readyClient({ enableSessionReplay: true })
    const sessionId = client.getSessionId()
    const pending = captureOne(client, '$screen').properties
    expect(pending.$sdk_debug_replay_event_trigger_status).toBe('trigger_pending')
    expect(pending.$sdk_debug_replay_pending_trigger_conditions).toEqual(['event_trigger'])
    expect(pending.$recording_status).toBe('disabled')

    client.capture('$pageview')
    await wait(50)
    await waitForNativePluginEvaluation(client)

    const activated = captureOne(client, 'after trigger').properties
    expect(activated.$session_id).toBe(sessionId)
    expect(activated.$sdk_debug_replay_event_trigger_status).toBe('trigger_activated')
    expect(activated.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
    expect(activated.$recording_status).toBe('active')
  })

  it('Under v2 pending trigger conditions name the pending group legs, never the v1 conditions', async () => {
    currentSessionRecording = {
      version: 2,
      linkedFlag: 'v1-flag',
      eventTriggers: ['$pageview'],
      triggerGroups: [
        {
          id: 'g1',
          name: 'Checkout',
          sampleRate: 1,
          conditions: {
            matchType: 'all',
            events: [{ name: 'purchase' }],
            flag: { flag: 'replay-flag' },
          },
        },
      ],
      endpoint: '/s/',
    }
    currentFlags = { 'replay-flag': false, 'v1-flag': false }
    await warmup()

    const client = await readyClient({ enableSessionReplay: true })
    const pending = captureOne(client, '$screen').properties
    expect(pending.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_disabled')
    expect(pending.$sdk_debug_replay_pending_trigger_conditions).toEqual([
      'trigger group "Checkout": event condition not matched',
      'trigger group "Checkout": linked flag condition not matched',
    ])

    client.capture('purchase')
    await wait(50)
    await waitForNativePluginEvaluation(client)
    advanceClock(30_000)
    expect(captureOne(client, '$screen').properties.$sdk_debug_replay_pending_trigger_conditions).toEqual([
      'trigger group "Checkout": linked flag condition not matched',
    ])

    currentFlags = { 'replay-flag': true, 'v1-flag': false }
    await reloadAndSettle(client)
    advanceClock(30_000)
    const recording = captureOne(client, '$screen').properties
    expect(recording.$sdk_debug_replay_capture_mode).toBe('screenshot')
    expect(recording.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
    expect(recording.$recording_status).toBe('active')
  })

  it('Same-named registered properties win over debug values, and caller ones win over both', async () => {
    nativeDebugMap = { $recording_status: 'disabled' }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    client.register({ $recording_status: 'registered', $sdk_debug_session_start: 'registered' })
    const { properties } = captureOne(client, '$screen', { $recording_status: 'caller' })
    expect(properties.$recording_status).toBe('caller')
    expect(properties.$sdk_debug_session_start).toBe('registered')

    client.unregister('$recording_status')
    client.unregister('$sdk_debug_session_start')
    advanceClock(WINDOW_MS)
    const next = captureOne(client, '$screen').properties
    expect(next.$recording_status).toBe('disabled')
    expect(next.$sdk_debug_session_start).toBe(
      client.getPersistedProperty(PostHogPersistedProperty.SessionStartTimestamp)
    )
  })

  it('A caller-supplied optional-bundle key on a custom event is kept', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client, 'custom event', { $sdk_debug_session_start: 123 })
    expect(properties.$sdk_debug_session_start).toBe(123)
    expect(bundleKeysOf(properties)).toEqual(['$sdk_debug_session_start'])
  })

  it('Capture mode is screenshot when screenshot recording is on', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client, '$screen')
    expect(properties.$sdk_debug_replay_capture_mode).toBe('screenshot')

    advanceClock(WINDOW_MS)
    Platform.OS = 'macos'
    const onMacOS = captureOne(client, '$screen').properties
    expect(onMacOS.$sdk_debug_replay_capture_mode).toBeUndefined()
  })

  it('Capture mode is never a required key (mobile)', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    expect(captureOne(client).properties.$sdk_debug_replay_capture_mode).toBeUndefined()
  })

  it('Capture racing stop() yields a consistent status, never a torn read', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    expect(captureOne(client).properties.$recording_status).toBe('active')

    currentFlags = { 'replay-flag': false }
    const stopping = client.reloadFeatureFlagsAsync().then(() => waitForNativePluginEvaluation(client))
    const racing = captureOne(client).properties
    expect(['disabled', 'active']).toContain(racing.$recording_status)
    expect(racing.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
    await stopping

    const after = captureOne(client).properties
    expect(after.$recording_status).toBe('disabled')
    expect(after.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })

  it('A build failure attaches the stringified error and nothing else from the debug map', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    vi.spyOn(client, 'getKnownFeatureFlags').mockImplementation(() => {
      throw new Error('boom')
    })

    for (const event of ['custom event', '$screen']) {
      const { properties } = captureOne(client, event)
      expect(properties.$sdk_debug_error_capturing_properties).toBe('Error: boom')
      expect(debugKeysOf(properties)).toEqual(['$sdk_debug_error_capturing_properties'])
      for (const key of DEBUG_KEYS.filter((k) => k !== '$sdk_debug_error_capturing_properties')) {
        expect(properties[key]).toBeUndefined()
      }
    }
  })

  it('A build failure still reports a backed-up queue', async () => {
    const client = await readyClient({ enableSessionReplay: true, flushAt: 1 })
    client.capture('queued')
    vi.spyOn(client, 'getKnownFeatureFlags').mockImplementation(() => {
      throw new Error('boom')
    })

    const { properties } = captureOne(client)
    expect(properties.$sdk_debug_error_capturing_properties).toBe('Error: boom')
    expect(properties.$sdk_debug_pending_queue_size).toBe(1)
  })

  it('A successful build never attaches the error key', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client)
    expect(properties.$sdk_debug_error_capturing_properties).toBeUndefined()
    expect(properties.$recording_status).toBe('active')
    expect(properties.$sdk_debug_pending_queue_size).toBeUndefined()
  })

  it('attaches the pending queue size only once the queue reaches flushAt', async () => {
    const client = await readyClient({ flushAt: 2 })
    client.register({ $sdk_debug_pending_queue_size: -1 })
    expect(
      captureOne(client, 'custom event', { $sdk_debug_pending_queue_size: -2 }).properties.$sdk_debug_pending_queue_size
    ).toBeUndefined()

    client.capture('second')
    expect(captureOne(client).properties.$sdk_debug_pending_queue_size).toBe(2)
  })

  it('builds the debug map once per capture, under the caller properties', async () => {
    const client = await readyClient()
    const build = vi.spyOn(client as any, '_sessionReplayDebugProperties')

    const { properties } = captureOne(client, '$screen', { $recording_status: 'caller' })
    expect(build).toHaveBeenCalledTimes(1)
    expect(properties.$recording_status).toBe('caller')
  })

  it('autocapture carries the required keys even though it skips buildPayload', async () => {
    const client = await readyClient()
    const seen: CapturedEvent[] = []
    client.on('autocapture', (message: CapturedEvent) => seen.push(message))

    client.autocapture('touch', [])

    expect(seen).toHaveLength(1)
    expect(seen[0].event).toBe('$autocapture')
    expect(seen[0].properties.$recording_status).toBe('disabled')
    expect(seen[0].properties.$sdk_debug_pending_queue_size).toBeUndefined()
  })

  it('Exception event carries recording status', async () => {
    const client = await readyClient()
    const seen = observe(client)
    client.captureException(new Error('non-fatal'))
    const exception = seen.find((e) => e.event === '$exception')
    expect(exception?.properties.$recording_status).toBe('disabled')
  })

  it('Identify and set events carry recording status', async () => {
    const client = await readyClient()
    const seen = observe(client)
    client.on('identify', (message: any) => seen.push(message))
    client.identify('user-1', { plan: 'pro' })
    client.setPersonProperties({ seat: 2 })
    await wait(50)

    const identify = seen.find((e) => e.event === '$identify')
    const set = seen.find((e) => e.event === '$set')
    expect(identify?.properties.$recording_status).toBe('disabled')
    expect(set?.properties.$recording_status).toBe('disabled')
  })

  it('No replay integration installed still reports disabled', async () => {
    // The missing-plugin warning prints once per process; session-replay-missing-plugin.spec.ts covers it.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    modules.plugin = undefined
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client)
    expect(properties.$recording_status).toBe('disabled')
    expect(bundleKeysOf(properties)).toEqual([])
    await client.shutdown()
    warn.mockRestore()

    Platform.OS = 'macos'
    modules.plugin = pluginMock
    const onMacOS = await readyClient({ enableSessionReplay: true })
    const macProperties = captureOne(onMacOS).properties
    expect(macProperties.$recording_status).toBe('disabled')
    expect(bundleKeysOf(macProperties)).toEqual([])
  })

  it('No replay integration installed adds the fallback bundle to an eligible event (mobile)', async () => {
    modules.plugin = undefined
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client, '$screen')
    expect(properties.$recording_status).toBe('disabled')
    expect(typeof properties.$sdk_debug_session_start).toBe('number')
    expect(properties.$sdk_debug_replay_capture_mode).toBeUndefined()
    expect(properties.$sdk_debug_replay_event_trigger_status).toBeUndefined()
    expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBeUndefined()
    expect(properties.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
  })

  it('omits the trigger keys while session replay is off', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()

    const client = await readyClient({ enableSessionReplay: false })
    const { properties } = captureOne(client)
    expect(properties.$sdk_debug_replay_event_trigger_status).toBeUndefined()
    expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBeUndefined()
    expect(properties.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
  })

  it('reports both triggers as disabled when replay is on without any configured', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const { properties } = captureOne(client)
    expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_disabled')
    expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_disabled')
    expect(properties.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
  })

  describe('v2 trigger groups', () => {
    const V2_KEYS = [
      '$sdk_debug_replay_remote_trigger_matching_config',
      '$sdk_debug_replay_trigger_groups_count',
      '$sdk_debug_replay_matched_recording_trigger_groups',
    ]
    const everyoneGroup = { id: 'g1', name: 'Everyone', sampleRate: 1, conditions: { matchType: 'all' } }

    it('reports the flat triggers a v2 config replaces as disabled, like the native SDKs', async () => {
      currentSessionRecording = {
        version: 2,
        triggerGroups: [everyoneGroup],
        linkedFlag: 'replay-flag',
        eventTriggers: ['$pageview'],
        endpoint: '/s/',
      }
      currentFlags = { 'replay-flag': false }
      await warmup()

      const client = await readyClient({ enableSessionReplay: true })
      const { properties } = captureOne(client, '$screen')
      expect(properties.$recording_status).toBe('active')
      expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_disabled')
      expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_disabled')
      expect(properties.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
    })

    it('names the pending trigger group legs until one records', async () => {
      currentSessionRecording = {
        version: 2,
        triggerGroups: [
          {
            id: 'g1',
            name: 'Purchases',
            sampleRate: 1,
            conditions: { matchType: 'all', events: [{ name: 'purchase' }] },
          },
        ],
        endpoint: '/s/',
      }
      await warmup()

      const client = await readyClient({ enableSessionReplay: true })
      const waiting = captureOne(client, '$screen').properties
      expect(waiting.$recording_status).toBe('disabled')
      expect(waiting.$sdk_debug_replay_pending_trigger_conditions).toEqual([
        'trigger group "Purchases": event condition not matched',
      ])

      client.capture('purchase')
      await waitForNativePluginEvaluation(client)
      await waitForNativeChain(client)

      advanceClock(WINDOW_MS)
      const recording = captureOne(client, '$screen').properties
      expect(recording.$recording_status).toBe('active')
      expect(recording.$sdk_debug_replay_matched_recording_trigger_groups).toEqual([
        { id: 'g1', name: 'Purchases', matched: true, sampled: true },
      ])
      expect(recording.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
    })

    it('sends the trigger group keys with the throttled bundle, not on every event', async () => {
      currentSessionRecording = { version: 2, triggerGroups: [everyoneGroup], endpoint: '/s/' }
      await warmup()

      const client = await readyClient({ enableSessionReplay: true })
      const custom = captureOne(client).properties
      expect(custom.$recording_status).toBe('active')
      expect(V2_KEYS.filter((key) => custom[key] !== undefined)).toEqual([])

      const carrier = captureOne(client, '$screen').properties
      expect(carrier.$sdk_debug_replay_remote_trigger_matching_config).toBe('v2_trigger_groups')
      expect(carrier.$sdk_debug_replay_trigger_groups_count).toBe(1)
      expect(carrier.$sdk_debug_replay_matched_recording_trigger_groups).toEqual([
        { id: 'g1', name: 'Everyone', matched: true, sampled: true },
      ])

      const withinWindow = captureOne(client, '$screen').properties
      expect(V2_KEYS.filter((key) => withinWindow[key] !== undefined)).toEqual([])

      advanceClock(WINDOW_MS)
      const nextWindow = captureOne(client, '$screen').properties
      expect(V2_KEYS.filter((key) => nextWindow[key] !== undefined)).toEqual(V2_KEYS)
    })

    const purchasesGroup = {
      id: 'g1',
      name: 'Purchases',
      sampleRate: 1,
      conditions: { matchType: 'all', events: [{ name: 'purchase' }] },
    }

    it('reports the trigger status keys for a manual start its group holds before native is set up', async () => {
      currentSessionRecording = { version: 2, triggerGroups: [purchasesGroup], endpoint: '/s/' }
      await warmup()

      const client = await readyClient({ enableSessionReplay: false })
      await client.startSessionRecording()

      const { properties } = captureOne(client, '$screen')
      expect(properties.$sdk_debug_replay_remote_trigger_matching_config).toBe('v2_trigger_groups')
      expect(properties.$sdk_debug_replay_trigger_groups_count).toBe(1)
      expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_disabled')
      expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_disabled')
      expect(properties.$sdk_debug_replay_pending_trigger_conditions).toEqual([
        'trigger group "Purchases": event condition not matched',
      ])
    })

    it('drops the trigger status keys once the app stops a start its group holds', async () => {
      currentSessionRecording = { version: 2, triggerGroups: [purchasesGroup], endpoint: '/s/' }
      await warmup()

      const client = await readyClient({ enableSessionReplay: false })
      await client.startSessionRecording()
      await client.stopSessionRecording()

      const { properties } = captureOne(client, '$screen')
      expect(properties.$sdk_debug_replay_event_trigger_status).toBeUndefined()
      expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBeUndefined()
      expect(properties.$sdk_debug_replay_pending_trigger_conditions).toBeUndefined()
    })

    it('drops the trigger group keys after a stop, a v1 config and a new manual start with replay off', async () => {
      currentSessionRecording = { version: 2, triggerGroups: [everyoneGroup], endpoint: '/s/' }
      await warmup()

      const client = await readyClient({ enableSessionReplay: false })
      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)
      advanceClock(WINDOW_MS)
      expect(captureOne(client, '$screen').properties.$sdk_debug_replay_remote_trigger_matching_config).toBe(
        'v2_trigger_groups'
      )

      await client.stopSessionRecording()
      currentSessionRecording = { endpoint: '/s/' }
      currentRemoteConfig = { hasFeatureFlags: true, sessionRecording: { endpoint: '/s/' } }
      await client.reloadRemoteConfigAsync?.()
      await client.reloadFeatureFlagsAsync()
      await waitForNativeChain(client)
      await client.startSessionRecording()
      await waitForNativeChain(client)
      advanceClock(WINDOW_MS)

      const { properties } = captureOne(client, '$screen')
      expect(V2_KEYS.filter((key) => properties[key] !== undefined)).toEqual([])
    })

    it('carries the trigger group keys on a manual recording with replay off', async () => {
      currentSessionRecording = { version: 2, triggerGroups: [everyoneGroup], endpoint: '/s/' }
      await warmup()

      const client = await readyClient({ enableSessionReplay: false })
      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)

      advanceClock(WINDOW_MS)
      const { properties } = captureOne(client, '$screen')
      expect(properties.$recording_status).toBe('active')
      expect(properties.$sdk_debug_replay_remote_trigger_matching_config).toBe('v2_trigger_groups')
      expect(properties.$sdk_debug_replay_trigger_groups_count).toBe(1)
      expect(properties.$sdk_debug_replay_matched_recording_trigger_groups).toEqual([
        { id: 'g1', name: 'Everyone', matched: true, sampled: true },
      ])
    })

    it('keeps the trigger group keys when the native stop for an app stop fails with replay off', async () => {
      currentSessionRecording = { version: 2, triggerGroups: [everyoneGroup], endpoint: '/s/' }
      await warmup()

      const client = await readyClient({ enableSessionReplay: false })
      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)
      pluginMock.stopRecording.mockRejectedValueOnce(new Error('bridge down'))

      await client.stopSessionRecording()
      advanceClock(WINDOW_MS)

      const { properties } = captureOne(client, '$screen')
      expect(properties.$sdk_debug_replay_remote_trigger_matching_config).toBe('v2_trigger_groups')
    })

    it('leaves the previous session trigger group keys off the first event of a new session', async () => {
      currentSessionRecording = {
        version: 2,
        triggerGroups: [
          {
            id: 'g1',
            name: 'Purchases',
            sampleRate: 1,
            conditions: { matchType: 'all', events: [{ name: 'purchase' }] },
          },
        ],
        endpoint: '/s/',
      }
      await warmup()

      const client = await readyClient({ enableSessionReplay: true })
      client.capture('purchase')
      await waitForNativePluginEvaluation(client)
      await waitForNativeChain(client)
      const previousSessionId = client.getSessionId()

      advanceClock(WINDOW_MS)
      client.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 3600 * 1000)
      const { properties } = captureOne(client, '$screen')

      expect(properties.$session_id).not.toBe(previousSessionId)
      expect(V2_KEYS.filter((key) => properties[key] !== undefined)).toEqual([])
    })
  })

  // The flags-driven pause is the stop path that owns the JS recording flag; the manual
  // stopSessionRecording() leaves it untouched so a later flags reload cannot restart it.
  const pauseViaLinkedFlag = async (client: PostHog): Promise<void> => {
    currentFlags = { 'replay-flag': false }
    await client.reloadFeatureFlagsAsync()
    await waitForNativePluginEvaluation(client)
    expect(pluginMock.stopRecording).toHaveBeenCalled()
  }

  it('Stopping recording clears the hold reason', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    expect(captureOne(client).properties.$recording_status).toBe('active')

    await pauseViaLinkedFlag(client)
    const { properties } = captureOne(client, '$screen')
    expect(properties.$recording_status).toBe('disabled')
    expect(properties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })

  it('Config-derived keys remain present while a linked flag pauses a wanted recording', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    await pauseViaLinkedFlag(client)
    const { properties } = captureOne(client, '$screen')
    expect(properties.$recording_status).toBe('disabled')
    expect(properties.$sdk_debug_replay_capture_mode).toBe('screenshot')
    expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_pending')
  })

  it('Config-derived keys are absent when replay was never enabled', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const { properties } = captureOne(await readyClient({ enableSessionReplay: false }), '$screen')
    expect(properties.$recording_status).toBe('disabled')
    expect(properties.$sdk_debug_replay_capture_mode).toBeUndefined()
  })

  it('A previous-process crash carries no live debug state', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const start = client.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)!
    const seen = observe(client)
    client.capture('$exception', { $exception_list: [] }, { timestamp: new Date(start - 1000) })
    client.capture('backdated custom', {}, { timestamp: new Date(start - 1).toISOString() })

    expect(seen).toHaveLength(2)
    for (const event of seen) {
      expect(debugKeysOf(event.properties)).toEqual([])
      expect(Object.keys(event.properties).some((key) => key.startsWith('$sdk_debug_'))).toBe(false)
      expect(event.properties).not.toHaveProperty('$recording_status')
    }
  })

  it('A previous-process crash does not claim or start the window', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const start = client.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)!
    client.capture('$exception', { $exception_list: [] }, { timestamp: new Date(start - 1000) })

    expect(bundleKeysOf(captureOne(client, '$screen').properties)).toContain('$sdk_debug_session_start')
  })

  it('A backdated event within the current session keeps the keys', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    const start = client.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)!
    const seen = observe(client)
    client.capture('$screen', {}, { timestamp: new Date(start + 1000) })
    client.capture('at session start', {}, { timestamp: new Date(start) })

    expect(seen).toHaveLength(2)
    for (const event of seen) {
      expect(event.properties.$recording_status).toBe('active')
    }
    expect(seen[0].properties.$sdk_debug_session_start).toBe(start)
    expect(bundleKeysOf(seen[1].properties)).toEqual([])
  })

  it('Active recording status implies the boolean getter is true', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    expect(captureOne(client).properties.$recording_status).toBe('active')
    expect(await client.isSessionReplayActive()).toBe(true)
  })

  it('Disabled recording status implies the boolean getter is false', async () => {
    modules.plugin = undefined
    const client = await readyClient({ enableSessionReplay: true })
    expect(captureOne(client).properties.$recording_status).toBe('disabled')
    expect(await client.isSessionReplayActive()).toBe(false)
  })

  it('Holding for remote config or minimum duration reports buffering', async () => {
    nativeDebugMap = {
      $recording_status: 'buffering',
      $sdk_debug_replay_flush_hold_reason: 'awaiting_remote_config',
      $sdk_debug_replay_internal_buffer_length: 3,
    }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)

    const { properties } = captureOne(client, '$screen')
    expect(properties.$recording_status).toBe('buffering')
    expect(properties.$sdk_debug_replay_flush_hold_reason).toBe('awaiting_remote_config')
    expect(properties.$sdk_debug_replay_internal_buffer_length).toBe(3)
  })

  it('Neither holding nor disabled reports active (native)', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    nativeDebugMap = { $recording_status: 'active' }
    await reloadAndSettle(client)

    const { properties } = captureOne(client)
    expect(properties.$recording_status).toBe('active')
    expect(properties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })

  it('Mobile hold reason is present only while buffering', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    nativeDebugMap = {
      $recording_status: 'buffering',
      $sdk_debug_replay_flush_hold_reason: 'awaiting_remote_config',
    }
    await reloadAndSettle(client)
    const buffering = captureOne(client, '$screen').properties
    expect(buffering.$sdk_debug_replay_flush_hold_reason).toBe('awaiting_remote_config')

    nativeDebugMap = { $recording_status: 'active' }
    await reloadAndSettle(client)

    advanceClock(WINDOW_MS)
    const active = captureOne(client, '$screen').properties
    expect(active.$recording_status).toBe('active')
    expect(active.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })

  it('Capture racing stop() yields a consistent status, never a torn read (native)', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    nativeDebugMap = {
      $recording_status: 'buffering',
      $sdk_debug_replay_flush_hold_reason: 'awaiting_remote_config',
    }
    await reloadAndSettle(client)
    expect(captureOne(client).properties.$recording_status).toBe('buffering')

    // The reload queues two refreshes (onFeatureFlags and the stop it triggers); gate both so
    // neither lands before the capture below races the stop.
    currentFlags = { 'replay-flag': false }
    nativeDebugMap = { $recording_status: 'disabled' }
    let releaseGetter: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseGetter = resolve
    })
    pluginMock.getSessionReplayDebugProperties.mockImplementation(async () => {
      await gate
      return nativeDebugMap
    })

    const reloading = client.reloadFeatureFlagsAsync().then(() => waitForNativePluginEvaluation(client))
    await wait(10)

    // Neither refresh has landed (their getters are gated above); the cache was cleared
    // synchronously in `_stopSessionRecording`, so JS's own disabled status stands rather than
    // the stale buffering map.
    const racing = captureOne(client).properties
    expect(racing.$recording_status).toBe('disabled')
    expect(racing.$sdk_debug_replay_flush_hold_reason).toBeUndefined()

    releaseGetter?.()
    await reloading
    await waitForNativeChain(client)

    const after = captureOne(client).properties
    expect(after.$recording_status).toBe('disabled')
    expect(after.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })

  it('Active recording status implies the boolean getter is true (native)', async () => {
    nativeRecording = true
    const client = await readyClient({ enableSessionReplay: true })
    nativeDebugMap = { $recording_status: 'active' }
    await reloadAndSettle(client)

    expect(captureOne(client).properties.$recording_status).toBe('active')
    expect(await client.isSessionReplayActive()).toBe(true)
  })

  it("native trigger keys never override JS's", async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()
    nativeDebugMap = {
      $sdk_debug_replay_event_trigger_status: 'trigger_disabled',
      $sdk_debug_replay_linked_flag_trigger_status: 'trigger_disabled',
      $sdk_debug_replay_pending_trigger_conditions: ['event_trigger'],
      $sdk_debug_replay_capture_mode: 'wireframe',
    }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)

    const { properties } = captureOne(client, '$screen')
    expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_pending')
    expect(properties.$sdk_debug_replay_pending_trigger_conditions).toEqual(['event_trigger'])
    expect(properties.$sdk_debug_replay_capture_mode).toBe('screenshot')
  })

  it('native disabled wins over a JS active', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$recording_status).toBe('active')

    nativeDebugMap = { $recording_status: 'disabled' }
    await reloadAndSettle(client)

    const { properties } = captureOne(client)
    expect(properties.$recording_status).toBe('disabled')
  })

  it('refreshes native debug properties on AppState becoming active', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()

    const changeCalls = (AppState.addEventListener as any).mock.calls.filter(([event]: [string]) => event === 'change')
    const listener = changeCalls[changeCalls.length - 1][1]
    listener('active')
    await waitForNativeChain(client)

    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalled()
  })

  it('refreshes native debug properties on a feature-flags reload', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    await reloadAndSettle(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()

    await reloadAndSettle(client)

    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalled()
  })

  it('a flags reload that stops recording refreshes no more often than one that changes nothing', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()
    await reloadAndSettle(client)
    const unchangedReloadCalls = pluginMock.getSessionReplayDebugProperties.mock.calls.length
    pluginMock.getSessionReplayDebugProperties.mockClear()

    await pauseViaLinkedFlag(client)
    await waitForNativeChain(client)

    const stopReloadCalls = pluginMock.getSessionReplayDebugProperties.mock.calls.length
    expect(stopReloadCalls).toBeGreaterThanOrEqual(1)
    expect(stopReloadCalls).toBeLessThanOrEqual(unchangedReloadCalls)
  })

  it('refreshes native debug properties after starting session recording', async () => {
    const client = await readyClient()
    pluginMock.getSessionReplayDebugProperties.mockClear()

    await client.startSessionRecording()
    await waitForNativeChain(client)

    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalled()
  })

  it('refreshes native debug properties after stopping session recording', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    pluginMock.getSessionReplayDebugProperties.mockClear()

    await client.stopSessionRecording()
    await waitForNativeChain(client)

    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalled()
  })

  it('refreshes native debug properties after an event-trigger activation', async () => {
    currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    pluginMock.getSessionReplayDebugProperties.mockClear()

    client.capture('$pageview')
    await wait(50)
    await waitForNativeChain(client)

    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalled()
  })

  it('Empty native map (no integration) leaves JS status standing', async () => {
    nativeDebugMap = {}
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)

    const { properties } = captureOne(client)
    expect(properties.$recording_status).toBe('active')
    expect(properties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
    expect(properties.$sdk_debug_replay_internal_buffer_length).toBeUndefined()
  })

  it('a capture re-reads a buffering map once the refresh interval has passed', async () => {
    nativeDebugMap = { $recording_status: 'buffering', $sdk_debug_replay_flush_hold_reason: 'below_minimum_duration' }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$recording_status).toBe('buffering')
    pluginMock.getSessionReplayDebugProperties.mockClear()

    nativeDebugMap = { $recording_status: 'active' }
    captureOne(client, 'inside the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).not.toHaveBeenCalled()

    ;(client as any)._nativeSessionReplayDebugRefreshedAt = 0
    captureOne(client, 'after the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalledTimes(1)

    const { properties } = captureOne(client, 'refreshed')
    expect(properties.$recording_status).toBe('active')
    expect(properties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })

  it('a capture re-reads an active map once the refresh interval has passed, so the buffer length moves both ways', async () => {
    nativeDebugMap = { $recording_status: 'active', $sdk_debug_replay_internal_buffer_length: 2 }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$sdk_debug_replay_internal_buffer_length).toBe(2)
    pluginMock.getSessionReplayDebugProperties.mockClear()

    nativeDebugMap = { $recording_status: 'active', $sdk_debug_replay_internal_buffer_length: 5 }
    captureOne(client, 'inside the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).not.toHaveBeenCalled()

    ;(client as any)._nativeSessionReplayDebugRefreshedAt = 0
    captureOne(client, 'after the interval')
    await waitForNativeChain(client)
    expect(captureOne(client, 'grown').properties.$sdk_debug_replay_internal_buffer_length).toBe(5)

    nativeDebugMap = { $recording_status: 'active', $sdk_debug_replay_internal_buffer_length: 1 }
    ;(client as any)._nativeSessionReplayDebugRefreshedAt = 0
    captureOne(client, 'after another interval')
    await waitForNativeChain(client)
    expect(captureOne(client, 'drained').properties.$sdk_debug_replay_internal_buffer_length).toBe(1)
  })

  it('a session rotation re-reads the native map so a newly sampled session reports active', async () => {
    nativeDebugMap = { $recording_status: 'disabled' }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$recording_status).toBe('disabled')

    nativeDebugMap = { $recording_status: 'active' }
    client.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, Date.now() - 3600 * 1000)
    captureOne(client, 'rotates the session')
    await waitForNativeChain(client)

    expect(captureOne(client, 'after rotation').properties.$recording_status).toBe('active')
  })

  it('resetSessionId re-reads the native map', async () => {
    nativeDebugMap = { $recording_status: 'disabled' }
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()

    nativeDebugMap = { $recording_status: 'active' }
    client.resetSessionId()
    await waitForNativeChain(client)

    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalled()
    expect(captureOne(client, 'after reset').properties.$recording_status).toBe('active')
  })

  it('a capture re-reads a disabled map once the refresh interval has passed while replay is on', async () => {
    nativeDebugMap = { $recording_status: 'disabled' }
    const client = await readyClient({ enableSessionReplay: true })
    await reloadAndSettle(client)
    expect(captureOne(client).properties.$recording_status).toBe('disabled')
    pluginMock.getSessionReplayDebugProperties.mockClear()

    // Native activates on its own, with no rotation or lifecycle event JS can see.
    nativeDebugMap = { $recording_status: 'active' }
    captureOne(client, 'inside the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).not.toHaveBeenCalled()
    expect(captureOne(client, 'still cached').properties.$recording_status).toBe('disabled')

    advanceClock(6_000)
    captureOne(client, 'after the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalledTimes(1)
    expect(captureOne(client, 'refreshed').properties.$recording_status).toBe('active')
  })

  it('a native map without a status does not erase the provisional status of a manual start', async () => {
    const client = await readyClient()
    pluginMock.isEnabled.mockResolvedValue(true)
    await client.startSessionRecording()
    await waitForNativeChain(client)

    expect(captureOne(client, 'after start').properties.$recording_status).toBe('active')

    nativeDebugMap = { $recording_status: 'buffering' }
    advanceClock(6_000)
    captureOne(client, 'retry')
    await waitForNativeChain(client)
    expect(captureOne(client, 'native answered').properties.$recording_status).toBe('buffering')
  })

  it('a manual start with replay off still reports the required trigger statuses', async () => {
    const client = await readyClient()
    expect(captureOne(client, 'before start').properties.$sdk_debug_replay_event_trigger_status).toBeUndefined()

    pluginMock.isEnabled.mockResolvedValue(true)
    await client.startSessionRecording()
    await waitForNativeChain(client)

    const { properties } = captureOne(client, 'after start')
    expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_disabled')
    expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_disabled')
  })

  it('a native map without a status is re-read from the capture path while replay is on', async () => {
    nativeDebugMap = {}
    const client = await readyClient({ enableSessionReplay: true })
    await reloadAndSettle(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()

    nativeDebugMap = { $recording_status: 'active', $sdk_debug_replay_internal_buffer_length: 3 }
    captureOne(client, 'inside the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).not.toHaveBeenCalled()

    advanceClock(6_000)
    captureOne(client, 'after the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalledTimes(1)
    const refreshed = captureOne(client, 'refreshed').properties
    expect(refreshed.$recording_status).toBe('active')
    expect(refreshed.$sdk_debug_replay_internal_buffer_length).toBe(3)
  })

  it('a failed native read is throttled like a successful one', async () => {
    nativeDebugMap = { $recording_status: 'active' }
    const client = await readyClient({ enableSessionReplay: true })
    await reloadAndSettle(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()
    pluginMock.getSessionReplayDebugProperties.mockRejectedValue(new Error('bridge down'))

    advanceClock(6_000)
    captureOne(client, 'first retry')
    await waitForNativeChain(client)
    captureOne(client, 'inside the interval')
    captureOne(client, 'still inside')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalledTimes(1)
    expect(captureOne(client, 'keeps the last map').properties.$recording_status).toBe('active')

    advanceClock(6_000)
    captureOne(client, 'next interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).toHaveBeenCalledTimes(2)
  })

  it('a disabled map is not re-read from the capture path while replay is off', async () => {
    nativeDebugMap = { $recording_status: 'disabled' }
    const client = await readyClient()
    await reloadAndSettle(client)
    pluginMock.getSessionReplayDebugProperties.mockClear()

    advanceClock(6_000)
    captureOne(client, 'after the interval')
    await waitForNativeChain(client)
    expect(pluginMock.getSessionReplayDebugProperties).not.toHaveBeenCalled()
  })

  it('a refresh that was in flight when recording stopped cannot write its stale map back', async () => {
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$recording_status).toBe('active')

    // Park one refresh on the bridge holding a pre-stop `buffering` map, then park the refresh
    // the stop enqueues behind it, so a capture can land after the stale map returns but before
    // the post-stop one does.
    const gates: Array<() => void> = []
    pluginMock.getSessionReplayDebugProperties
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => gates.push(resolve))
        return { $recording_status: 'buffering', $sdk_debug_replay_flush_hold_reason: 'below_minimum_duration' }
      })
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => gates.push(resolve))
        return { $recording_status: 'disabled' }
      })
    ;(client as any)._nativeSessionReplayDebugRefreshedAt = 0
    ;(client as any)._nativeSessionReplayDebugProperties = { $recording_status: 'buffering' }
    captureOne(client, 'kicks the stale re-read')
    await wait(10)
    expect(gates).toHaveLength(1)

    // Native's state after the stop, for the capture-path re-read a `disabled` map now gets.
    nativeDebugMap = { $recording_status: 'disabled' }
    const stopping = client.stopSessionRecording()
    await wait(10)
    gates[0]()
    await wait(10)

    const racing = captureOne(client, 'after the stale map returned').properties
    expect(racing.$recording_status).not.toBe('buffering')
    expect(racing.$sdk_debug_replay_flush_hold_reason).toBeUndefined()

    expect(gates).toHaveLength(2)
    gates[1]()
    await stopping
    await waitForNativeChain(client)
    expect(captureOne(client, 'settled').properties.$recording_status).toBe('disabled')
  })

  it('a manual stop reports disabled before the native refresh lands', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$recording_status).toBe('active')

    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    nativeDebugMap = { $recording_status: 'disabled' }
    pluginMock.getSessionReplayDebugProperties.mockImplementation(async () => {
      await gate
      return nativeDebugMap
    })
    await client.stopSessionRecording()

    // The post-stop refresh is still parked on the bridge; the JS recording flag is untouched
    // by a manual stop, so only the provisional map keeps this from reading `active`.
    expect(captureOne(client, 'after stop').properties.$recording_status).toBe('disabled')

    release?.()
    await waitForNativeChain(client)
    expect(captureOne(client, 'settled').properties.$recording_status).toBe('disabled')
  })

  it('a manual start reports active before the native refresh lands', async () => {
    const client = await readyClient()
    await waitForNativeChain(client)
    expect(captureOne(client).properties.$recording_status).toBe('disabled')

    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    nativeDebugMap = { $recording_status: 'buffering', $sdk_debug_replay_flush_hold_reason: 'below_minimum_duration' }
    pluginMock.getSessionReplayDebugProperties.mockImplementation(async () => {
      await gate
      return nativeDebugMap
    })
    pluginMock.isEnabled.mockResolvedValue(true)
    await client.startSessionRecording()

    // A manual start never sets the JS recording flag, so only the provisional map keeps this
    // from reading `disabled` while `isSessionReplayActive()` is already true.
    expect(captureOne(client, 'after start').properties.$recording_status).toBe('active')
    expect(await client.isSessionReplayActive()).toBe(true)

    release?.()
    await waitForNativeChain(client)
    expect(captureOne(client, 'settled').properties.$recording_status).toBe('buffering')
  })

  it('Stopping recording clears the hold reason (native)', async () => {
    currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
    currentFlags = { 'replay-flag': true }
    nativeDebugMap = {
      $recording_status: 'buffering',
      $sdk_debug_replay_flush_hold_reason: 'awaiting_remote_config',
    }
    await warmup()
    const client = await readyClient({ enableSessionReplay: true })
    await waitForNativeChain(client)
    expect(captureOne(client, '$screen').properties.$sdk_debug_replay_flush_hold_reason).toBe('awaiting_remote_config')

    nativeDebugMap = { $recording_status: 'disabled' }
    await pauseViaLinkedFlag(client)
    await waitForNativeChain(client)

    advanceClock(WINDOW_MS)
    const { properties } = captureOne(client, '$screen')
    expect(properties.$recording_status).toBe('disabled')
    expect(properties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
  })
  describe('replay intentionally off', () => {
    const OFF_KEYS = ['$recording_status']
    const FULL_BUNDLE_KEYS = [
      '$sdk_debug_session_start',
      '$sdk_debug_replay_capture_mode',
      '$sdk_debug_replay_event_trigger_status',
      '$sdk_debug_replay_linked_flag_trigger_status',
    ]

    const expectOffShape = (properties: Record<string, any>): void => {
      expect(debugKeysOf(properties).sort()).toEqual([...OFF_KEYS].sort())
      expect(properties.$recording_status).toBe('disabled')
    }

    const expectOnShape = (properties: Record<string, any>): void => {
      for (const key of FULL_BUNDLE_KEYS) {
        expect(properties[key]).toBeDefined()
      }
    }

    // Caches a /config response with the given fields, then starts the client that reads it.
    const readyWithRemoteConfig = async (
      remoteConfig: Record<string, any>,
      options: Record<string, unknown> = { enableSessionReplay: true }
    ): Promise<PostHog> => {
      currentRemoteConfig = remoteConfig
      const client = await readyClient(options)
      await client.reloadRemoteConfigAsync?.()
      await waitForNativeChain(client)
      return client
    }

    it('local off sends only the status on a custom event and an eligible screen', async () => {
      const client = await readyClient({ enableSessionReplay: false })
      expectOffShape(captureOne(client).properties)
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('local off adds the queue depth once the queue reaches flushAt', async () => {
      const client = await readyClient({ enableSessionReplay: false, flushAt: 1 })
      client.capture('first')
      const { properties } = captureOne(client, '$screen')
      expect(debugKeysOf(properties).sort()).toEqual([...OFF_KEYS, '$sdk_debug_pending_queue_size'].sort())
      expect(properties.$recording_status).toBe('disabled')
      expect(properties.$sdk_debug_pending_queue_size).toBe(1)
    })

    it('remote off (sessionRecording false) sends only the status', async () => {
      const client = await readyWithRemoteConfig({ sessionRecording: false })
      expectOffShape(captureOne(client).properties)
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('remote off keeps the replay keys until native reports the recorder stopped', async () => {
      const client = await readyClient({ enableSessionReplay: true })
      nativeDebugMap = { $recording_status: 'active' }
      ;(client as any)._invalidateNativeSessionReplayDebugProperties()
      await waitForNativeChain(client)

      currentRemoteConfig = { sessionRecording: false }
      await client.reloadRemoteConfigAsync?.()
      await waitForNativeChain(client)
      const running = captureOne(client, '$screen').properties
      expectOnShape(running)
      expect(running.$recording_status).toBe('active')

      nativeDebugMap = { $recording_status: 'disabled' }
      ;(client as any)._invalidateNativeSessionReplayDebugProperties()
      await waitForNativeChain(client)
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('a quota-limited mobile_recordings project reads as remote off', async () => {
      const client = await readyWithRemoteConfig({
        sessionRecording: { endpoint: '/s/' },
        quotaLimited: ['mobile_recordings'],
      })
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('remote replay turned back on restores the replay keys on the next event', async () => {
      const client = await readyWithRemoteConfig({ sessionRecording: false })
      expectOffShape(captureOne(client, '$screen').properties)

      currentRemoteConfig = { sessionRecording: { endpoint: '/s/' } }
      await client.reloadRemoteConfigAsync?.()
      await waitForNativeChain(client)
      expectOnShape(captureOne(client, '$screen').properties)
    })

    it('a lifted mobile_recordings quota limit restores the replay keys on the next event', async () => {
      const client = await readyWithRemoteConfig({
        sessionRecording: { endpoint: '/s/' },
        quotaLimited: ['mobile_recordings'],
      })
      expectOffShape(captureOne(client, '$screen').properties)

      currentRemoteConfig = { sessionRecording: { endpoint: '/s/' } }
      await client.reloadRemoteConfigAsync?.()
      await waitForNativeChain(client)
      expectOnShape(captureOne(client, '$screen').properties)
    })

    it('a quota limit on another product does not turn replay off', async () => {
      const client = await readyWithRemoteConfig({
        sessionRecording: { endpoint: '/s/' },
        quotaLimited: ['events'],
      })
      expectOnShape(captureOne(client, '$screen').properties)
    })

    it('a missing remote config keeps the normal shape', async () => {
      const client = await readyClient({ enableSessionReplay: true })
      expectOnShape(captureOne(client, '$screen').properties)
    })

    it('a manual start under remote off reports what native reports', async () => {
      const client = await readyWithRemoteConfig({ sessionRecording: false }, { enableSessionReplay: false })
      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)
      advanceClock(WINDOW_MS)
      const running = captureOne(client, '$screen').properties
      expectOnShape(running)
      expect(running.$recording_status).toBe('active')

      nativeDebugMap = { $recording_status: 'disabled' }
      ;(client as any)._invalidateNativeSessionReplayDebugProperties()
      await waitForNativeChain(client)
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('a manual start while the option is off keeps the normal shape until it is stopped', async () => {
      const client = await readyClient({ enableSessionReplay: false })
      expectOffShape(captureOne(client, 'before start').properties)

      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)
      advanceClock(WINDOW_MS)
      expectOnShape(captureOne(client, '$screen').properties)

      await client.stopSessionRecording()
      await waitForNativeChain(client)
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('stopSessionRecording with the option on reads as off', async () => {
      const client = await readyClient({ enableSessionReplay: true })
      expectOnShape(captureOne(client, '$screen').properties)

      await client.stopSessionRecording()
      await waitForNativeChain(client)
      expectOffShape(captureOne(client, '$screen').properties)
    })

    it('an app stop holds across a linked flag turning on again, and an app start restores the replay keys', async () => {
      currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
      currentFlags = { 'replay-flag': true }
      await warmup()
      const client = await readyClient({ enableSessionReplay: true })
      await waitForNativeChain(client)

      await client.stopSessionRecording()
      await waitForNativeChain(client)
      expectOffShape(captureOne(client, '$screen').properties)

      currentFlags = { 'replay-flag': false }
      await reloadAndSettle(client)
      currentFlags = { 'replay-flag': true }
      await reloadAndSettle(client)
      expect(nativeRecording).toBe(false)
      expectOffShape(captureOne(client, '$screen').properties)

      await client.startSessionRecording()
      await waitForNativeChain(client)
      expect(nativeRecording).toBe(true)

      advanceClock(WINDOW_MS)
      const { properties } = captureOne(client, '$screen')
      expectOnShape(properties)
      expect(properties.$recording_status).toBe('active')
    })

    it('being opted out reads as off', async () => {
      const client = await readyClient({ enableSessionReplay: true })
      await client.optOut()
      expectOffShape((client as any)._sessionReplayDebugProperties())
    })

    it('a pending linked flag keeps every key', async () => {
      currentSessionRecording = { linkedFlag: 'replay-flag', endpoint: '/s/' }
      currentFlags = { 'replay-flag': false }
      await warmup()
      const client = await readyClient({ enableSessionReplay: true })
      const { properties } = captureOne(client, '$screen')
      expectOnShape(properties)
      expect(properties.$sdk_debug_replay_linked_flag_trigger_status).toBe('trigger_pending')
      expect(properties.$sdk_debug_replay_capture_mode).toBe('screenshot')
    })

    it('a pending event trigger keeps every key', async () => {
      currentSessionRecording = { eventTriggers: ['$pageview'], endpoint: '/s/' }
      await warmup()
      const client = await readyClient({ enableSessionReplay: true })
      const { properties } = captureOne(client, '$screen')
      expectOnShape(properties)
      expect(properties.$sdk_debug_replay_event_trigger_status).toBe('trigger_pending')
      expect(properties.$sdk_debug_replay_pending_trigger_conditions).toEqual(['event_trigger'])
    })

    it('an event captured while off does not use up the optional bundle window', async () => {
      const client = await readyClient({ enableSessionReplay: false })
      expectOffShape(captureOne(client, '$screen').properties)

      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)

      expect(captureOne(client, '$screen').properties.$sdk_debug_session_start).toEqual(expect.any(Number))
    })

    it('a replay-named key the SDK does not own stays on an off event', async () => {
      const client = await readyClient({ enableSessionReplay: false })
      const { properties } = captureOne(client, '$screen', { $sdk_debug_replay_app_note: 3 })
      expect(properties.$sdk_debug_replay_app_note).toBe(3)
    })

    it('turning replay back on restores the normal shape on the next event', async () => {
      const client = await readyClient({ enableSessionReplay: false })
      expectOffShape(captureOne(client, '$screen').properties)

      pluginMock.isEnabled.mockResolvedValue(true)
      await client.startSessionRecording()
      await waitForNativeChain(client)
      expectOnShape(captureOne(client, '$screen').properties)
    })
  })

  describe('optional bundle window', () => {
    // The window only exists while replay is on; native reports `disabled` so the events keep a
    // fixed status.
    beforeEach(() => {
      nativeDebugMap = { $recording_status: 'disabled' }
    })

    const readyReplayClient = async (options: Record<string, unknown> = {}): Promise<PostHog> => {
      const client = await readyClient({ enableSessionReplay: true, ...options })
      await waitForNativeChain(client)
      return client
    }

    const observeAll = (client: PostHog): CapturedEvent[] => {
      const seen: CapturedEvent[] = []
      client.on('*', (_type: string, message: any) => {
        if (message && typeof message === 'object' && typeof message.event === 'string') {
          seen.push(message)
        }
      })
      return seen
    }

    const carriesBundle = (event: CapturedEvent | undefined): boolean => bundleKeysOf(event!.properties).length > 0

    it('Only the first eligible event in a burst carries the optional bundle', async () => {
      const client = await readyReplayClient()
      const seen = observe(client)
      client.capture('$screen')
      client.capture('$pageview')
      client.capture('$autocapture')

      expect(seen.map(carriesBundle)).toEqual([true, false, false])
      for (const event of seen) {
        expect(event.properties.$recording_status).toBe('disabled')
      }
      expect(seen[0].properties.$sdk_debug_session_start).toEqual(expect.any(Number))
    })

    it('The window reopens 30 seconds after the carrying event was accepted', async () => {
      const client = await readyReplayClient()
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)

      advanceClock(WINDOW_MS - 1)
      const early = captureOne(client, '$screen')
      expect(early.properties.$recording_status).toBe('disabled')
      expect(carriesBundle(early)).toBe(false)

      advanceClock(1)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
    })

    it('The window starts at acceptance, not at property build', async () => {
      const client = await readyReplayClient({
        before_send: (event: any) => {
          if (event.event === '$slow') {
            advanceClock(10_000)
          }
          return event
        },
      })
      expect(carriesBundle(captureOne(client, '$slow'))).toBe(true)

      advanceClock(25_000)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(false)

      advanceClock(5_000)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
    })

    it('An event dropped by before_send does not start the window', async () => {
      const client = await readyReplayClient({
        before_send: (event: any) => (event.event === '$discarded' ? null : event),
      })
      const seen = observe(client)
      client.capture('$discarded')
      client.capture('$screen')

      expect(seen.map((e) => e.event)).toEqual(['$screen'])
      expect(carriesBundle(seen[0])).toBe(true)
    })

    it('A deduplicated $set does not start the window', async () => {
      const client = await readyReplayClient()
      const seen = observeAll(client)
      client.setPersonProperties({ plan: 'pro' })
      expect(seen.filter((e) => e.event === '$set')).toHaveLength(1)
      expect(carriesBundle(seen[0])).toBe(true)

      advanceClock(WINDOW_MS - 1_000)
      client.setPersonProperties({ plan: 'pro' })
      expect(seen.filter((e) => e.event === '$set')).toHaveLength(1)

      advanceClock(1_000)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
    })

    it('An event without the bundle does not start or move the window, even when the interval elapses in before_send', async () => {
      const client = await readyReplayClient({
        before_send: (event: any) => {
          if (event.event === '$inside' || event.event === 'custom') {
            advanceClock(25_000)
          }
          return event
        },
      })
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)

      advanceClock(10_000)
      expect(carriesBundle(captureOne(client, '$inside'))).toBe(false)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)

      advanceClock(5_000)
      expect(carriesBundle(captureOne(client, 'custom'))).toBe(false)
      advanceClock(WINDOW_MS - 20_000)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
    })

    it('The window follows the wall clock, not the event timestamp', async () => {
      const client = await readyReplayClient()
      const seen = observe(client)
      client.capture('$screen', {}, { timestamp: new Date(Date.now() + 3600 * 1000) })
      advanceClock(WINDOW_MS)
      client.capture('$screen')

      expect(seen.map(carriesBundle)).toEqual([true, true])
    })

    it('A property build that is not a capture carries no debug keys and never starts the window', async () => {
      const client = await readyReplayClient()
      const built = client.getCommonEventProperties()
      expect(bundleKeysOf(built)).toEqual([])
      expect(built.$recording_status).toBeUndefined()

      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
    })

    it('A capture inside before_send does not also carry the bundle', async () => {
      const ref: { client?: PostHog } = {}
      const client = await readyReplayClient({
        before_send: (event: any) => {
          if (event.event === '$outer') {
            ref.client?.capture('$inner')
          }
          return event
        },
      })
      ref.client = client
      const seen = observe(client)
      client.capture('$outer')

      expect(seen.map((e) => e.event)).toEqual(['$inner', '$outer'])
      expect(carriesBundle(seen[0])).toBe(false)
      expect(carriesBundle(seen[1])).toBe(true)
    })

    it('An outstanding claim does not expire while before_send runs', async () => {
      const ref: { client?: PostHog } = {}
      const client = await readyReplayClient({
        before_send: (event: any) => {
          if (event.event === '$slow') {
            advanceClock(WINDOW_MS + 1_000)
            ref.client?.capture('$inner')
          }
          return event
        },
      })
      ref.client = client
      const seen = observe(client)
      client.capture('$slow')

      expect(seen.map((e) => e.event)).toEqual(['$inner', '$slow'])
      expect(carriesBundle(seen[0])).toBe(false)
      expect(carriesBundle(seen[1])).toBe(true)
    })

    it('Eligibility is decided before before_send', async () => {
      const client = await readyReplayClient({
        before_send: (event: any) => {
          if (event.event === '$renamed') {
            event.event = 'custom name'
          } else if (event.event === 'custom') {
            event.event = '$custom'
          }
          return event
        },
      })
      const seen = observe(client)
      client.capture('$renamed')
      expect(seen[0].event).toBe('custom name')
      expect(carriesBundle(seen[0])).toBe(true)

      advanceClock(WINDOW_MS)
      client.capture('custom')
      expect(seen[1].event).toBe('$custom')
      expect(carriesBundle(seen[1])).toBe(false)

      client.capture('$screen')
      expect(carriesBundle(seen[2])).toBe(true)
    })

    it('$exception, $identify, $set, $create_alias and $groupidentify inside the window carry the required keys only', async () => {
      const client = await readyReplayClient()
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)

      const seen = observeAll(client)
      client.captureException(new Error('inside window'))
      client.identify('user-1', { plan: 'pro' })
      client.setPersonProperties({ seat: 2 })
      client.alias('user-1-alias')
      client.group('company', 'acme')
      await wait(50)

      const names = seen.map((e) => e.event)
      for (const name of ['$exception', '$identify', '$set', '$create_alias', '$groupidentify']) {
        expect(names).toContain(name)
      }
      for (const event of seen) {
        expect(event.properties.$recording_status).toBe('disabled')
        expect(bundleKeysOf(event.properties)).toEqual([])
      }
    })

    it('Closing the SDK instance clears the window', async () => {
      const client = await readyReplayClient()
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(false)

      await client.shutdown()
      expect(carriesBundle(captureOne(client, '$screen'))).toBe(true)
    })

    it('Removed keys never appear on any event', async () => {
      nativeDebugMap = {
        $recording_status: 'active',
        $sdk_debug_current_session_duration: 5,
        $sdk_debug_replay_throttle_delay_ms: 42,
      }
      const client = await readyReplayClient({ enableSessionReplay: true })
      await reloadAndSettle(client)
      const seen = observeAll(client)
      client.capture('custom event')
      client.capture('$screen')
      client.captureException(new Error('removed keys'))
      client.identify('user-1')
      await wait(50)

      expect(seen.length).toBeGreaterThanOrEqual(4)
      for (const event of seen) {
        for (const key of REMOVED_KEYS) {
          expect(event.properties).not.toHaveProperty(key)
        }
      }
      for (const key of REMOVED_KEYS) {
        expect(client.getCommonEventProperties()).not.toHaveProperty(key)
      }
    })
  })
})
