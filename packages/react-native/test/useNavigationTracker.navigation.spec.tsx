/** @vitest-environment jsdom */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { createRequire } from 'module'
import { useNavigationTracker } from '../src/hooks/useNavigationTracker'
import { PostHog } from '../src/posthog-rn'

// @react-navigation/native pulls in react-native sources, so load the core package that implements these hooks.
const loadNavigationCore = (): any => {
  const require = createRequire(import.meta.url)
  return require(require.resolve('@react-navigation/core', { paths: [require.resolve('@react-navigation/native')] }))
}
const { NavigationContext } = loadNavigationCore()

vi.mock('../src/optional/OptionalReactNativeNavigation', async () => {
  const { createRequire } = await import('module')
  const require = createRequire(import.meta.url)
  const core = require(
    require.resolve('@react-navigation/core', { paths: [require.resolve('@react-navigation/native')] })
  )
  return {
    OptionalReactNativeNavigation: { useNavigation: core.useNavigation, useNavigationState: core.useNavigationState },
  }
})

let client: PostHog
beforeEach(() => {
  client = new PostHog('test-token', { disabled: true, persistence: 'memory' })
  vi.spyOn(client, 'screen').mockResolvedValue(undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  cleanup()
  await client.shutdown()
  vi.restoreAllMocks()
})

const Tracker = ({ trackerClient }: { trackerClient: any }): null => {
  useNavigationTracker(undefined, trackerClient)
  return null
}

const WithNavigation = ({ navigation, trackerClient }: { navigation: any; trackerClient: any }): JSX.Element => (
  <NavigationContext.Provider value={navigation}>
    <Tracker trackerClient={trackerClient} />
  </NavigationContext.Provider>
)

describe('useNavigationTracker with React Navigation hooks', () => {
  it('starts tracking when a navigator appears without remounting the tracker', () => {
    const route = { name: 'Home' }
    const navigation = {
      getState: () => ({ index: 0, routes: [route] }),
      addListener: () => () => {},
      isReady: () => true,
      getCurrentRoute: () => route,
    }
    const { rerender } = render(<WithNavigation navigation={undefined} trackerClient={client} />)
    expect(console.warn).toHaveBeenCalledTimes(1)

    // React warns that the hook order changed, as it does on main, but the tracker keeps rendering.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rerender(<WithNavigation navigation={navigation} trackerClient={client} />)
    expect(client.screen).toHaveBeenCalledWith('Home', undefined)
  })

  it('does not throw for a non-client value when no navigator is found', () => {
    expect(() => render(<WithNavigation navigation={undefined} trackerClient="phc_token" />)).not.toThrow()
  })
})
