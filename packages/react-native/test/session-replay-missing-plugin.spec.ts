import { AppState, Linking } from 'react-native'
import { PostHog } from '../src'
import { setupReplayV1ConfigFetch, waitForExpect } from './test-utils'

vi.mock('../src/optional/OptionalPlugin', () => ({
  OptionalReactNativePluginVersion: undefined,
  OptionalReactNativePlugin: undefined,
}))

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn(() => ({ remove: () => {} })) as any

describe('session replay without the native plugin', () => {
  vi.useRealTimers()

  it('warns once without debug that replay needs @posthog/react-native-plugin', async () => {
    setupReplayV1ConfigFetch()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const replayWarnings = (): unknown[][] =>
      warn.mock.calls.filter(([message]) => String(message).includes('@posthog/react-native-plugin is not installed'))
    const newClient = (): PostHog =>
      new PostHog('test-token', {
        persistence: 'memory',
        enableSessionReplay: true,
        flushInterval: 0,
        errorTracking: { autocapture: false },
      })

    const first = newClient()
    await first.ready()
    await waitForExpect(2000, () => expect(replayWarnings()).toHaveLength(1))
    const second = newClient()
    await second.ready()
    await first.reloadFeatureFlagsAsync()

    expect(replayWarnings()).toHaveLength(1)
    await first.shutdown()
    await second.shutdown()
    warn.mockRestore()
  })
})
