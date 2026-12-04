import { useCallback, useEffect } from 'react'
import { OptionalReactNativeNavigation } from '../optional/OptionalReactNativeNavigation'
import type { PostHog } from '../posthog-rn'
import { PostHogAutocaptureNavigationTrackerOptions } from '../types'
import { useOverridablePostHog } from './utils'

const MISSING_NAVIGATOR_WARNING =
  '[PostHog] Screen autocapture is disabled because no navigation context was found. ' +
  'This usually means you use expo-router or PostHogProvider is outside your navigator. ' +
  'Set autocapture.captureScreens to false and call posthog.screen() manually, or render PostHogProvider inside the navigator. ' +
  'See https://posthog.com/docs/libraries/react-native#with-expo-router'

const warnedMissingNavigator = new WeakSet<object>()

function warnMissingNavigatorOnce(posthog: PostHog | undefined, error: unknown): void {
  // JavaScript callers can pass a non-object client, which WeakSet rejects.
  if (typeof posthog !== 'object' || posthog === null || warnedMissingNavigator.has(posthog)) {
    return
  }
  warnedMissingNavigator.add(posthog)
  console.warn(MISSING_NAVIGATOR_WARNING, error)
}

function _useNavigationTrackerDisabled(): void {
  return
}

function _useNavigationTracker(options?: PostHogAutocaptureNavigationTrackerOptions, client?: PostHog): void {
  // oxlint-disable-next-line react-hooks/rules-of-hooks -- This internal function is exported as useNavigationTracker.
  const posthog = useOverridablePostHog(client, 'useNavigationTracker')

  if (!OptionalReactNativeNavigation) {
    // NOTE: This is taken care of by the export, but we keep this here for TS
    throw new Error('No OptionalReactNativeNavigation')
  }

  let navigationState: any = undefined
  let navigation: any = undefined

  try {
    // oxlint-disable-next-line react/rules-of-hooks
    navigationState = OptionalReactNativeNavigation.useNavigationState((state: any) => state)
  } catch {
    // Static navigation setups may not expose state; the navigation object still reports the current route.
  }

  try {
    // oxlint-disable-next-line react/rules-of-hooks
    navigation = OptionalReactNativeNavigation.useNavigation()
  } catch (error) {
    // The navigation hooks add their own React hooks once a navigator exists, so keep every hook below this return.
    warnMissingNavigatorOnce(posthog, error)
    return
  }

  // oxlint-disable-next-line react/rules-of-hooks
  const trackRoute = useCallback((): void => {
    if (!navigation || !posthog) {
      return
    }
    if (typeof posthog.screen !== 'function') {
      console.error(
        '[PostHog] useNavigationTracker received a client without screen(). Call useNavigationTracker(options, client).'
      )
      return
    }

    let currentRoute: any = undefined

    // NOTE: This method is not typed correctly but is available and takes care of parsing the router state correctly
    try {
      let isReady = false
      try {
        isReady = (navigation as any).isReady()
      } catch (error) {
        // keep compatibility with older versions of react-navigation
        isReady = true
      }

      if (!isReady) {
        return
      }

      currentRoute = (navigation as any).getCurrentRoute()
    } catch (error) {
      // if this happens, we're not in a navigation context, so we can't track the route
      return
    }

    if (!currentRoute) {
      return
    }

    const { name, params } = currentRoute

    const currentRouteName = options?.routeToName?.(name, params) || name || 'Unknown'

    if (currentRouteName) {
      const properties = options?.routeToProperties?.(currentRouteName, params)
      posthog.screen(currentRouteName, properties)
    }
  }, [navigation, options, posthog])

  // oxlint-disable-next-line react/rules-of-hooks
  useEffect(() => {
    // NOTE: The navigation stacks may not be fully rendered initially. This means the first route can be missed (it doesn't update useNavigationState)
    // If missing we simply wait a tick and call it again.
    if (!navigationState) {
      const timeout = setTimeout(trackRoute, 1)
      return () => clearTimeout(timeout)
    }
    trackRoute()
  }, [navigationState, trackRoute])
}

export const useNavigationTracker = OptionalReactNativeNavigation
  ? _useNavigationTracker
  : _useNavigationTrackerDisabled
