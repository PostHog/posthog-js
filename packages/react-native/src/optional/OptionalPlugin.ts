import { Platform } from 'react-native'

// Optional native dependency; resolved at runtime via require()/try-catch below.
import type PostHogReactNativePlugin from '@posthog/react-native-plugin'
import type { PostHogPushIdentityProvider } from '../types'

/**
 * `@posthog/react-native-plugin` is the primary native plugin; we fall back to
 * `posthog-react-native-session-replay` (same surface minus the newer methods)
 * when only the legacy package is installed. Optional methods are absent on
 * older plugins, so callers check availability at runtime.
 *
 * `captureFatalException` is part of `PostHogReactNativePlugin` since the version that
 * moved fatal JavaScript exceptions onto the native SDK's own queue. Older plugins do not
 * expose it, so callers check existence before use and fall back to the JS event queue.
 */
export type PostHogReactNativePluginExtended = typeof PostHogReactNativePlugin & {
  setup?: (sessionId: string, sdkOptions: { [key: string]: any }, pluginConfig: { [key: string]: any }) => Promise<void>
  start?: (
    sessionId: string,
    sdkOptions: { [key: string]: any },
    sdkReplayConfig: { [key: string]: any },
    decideReplayConfig: { [key: string]: any }
  ) => Promise<void>
  startRecording?: (resumeCurrent: boolean) => Promise<void>
  stopRecording?: () => Promise<void>
  addExceptionStep?: (message: string, properties?: { [key: string]: any }) => Promise<void>
  registerPushNotificationToken?: (deviceToken: string, appId: string | null) => Promise<void>
  unregisterPushNotificationToken?: () => Promise<void>
  setOptOut?: (optOut: boolean) => Promise<void>
  capturePushNotificationOpened?: (properties: { [key: string]: any }) => Promise<void>
  setPushIdentityProvider?: (provider: PostHogPushIdentityProvider) => void
  reset?: (distinctId: string, anonymousId: string) => Promise<void>
  captureFatalException?: (distinctId: string, timestamp: string, properties: { [key: string]: any }) => Promise<void>
  getSessionReplayDebugProperties?: () => Promise<{ [key: string]: any }>
  markFatalExceptionHandled?: (message: string) => Promise<void>
  setAppLanguage?: (language: string | null) => Promise<void>
  setSessionReplayMinimumDuration?: (minimumDurationMs: number | null) => Promise<boolean>
}

export type OptionalPluginLoaders = {
  loadPrimary: () => PostHogReactNativePluginExtended
  loadPrimaryVersion: () => string | undefined
  loadLegacy: () => PostHogReactNativePluginExtended
}

let legacyPluginWarned = false

export const resolveOptionalPlugin = (
  platformOS: string,
  loaders?: OptionalPluginLoaders
): { plugin: PostHogReactNativePluginExtended | undefined; version: string | undefined } => {
  let plugin: PostHogReactNativePluginExtended | undefined
  let version: string | undefined

  if (platformOS !== 'web') {
    try {
      plugin = loaders ? loaders.loadPrimary() : require('@posthog/react-native-plugin')
      try {
        version = loaders ? loaders.loadPrimaryVersion() : require('@posthog/react-native-plugin/package.json')?.version
      } catch {
        // Strict resolvers can reject this unexported subpath on older plugin versions.
        // Metro falls back to file-based resolution, so version logging only degrades to unknown where needed.
      }
    } catch {}

    // The legacy fallback is session-replay only and has no macOS support, so it's skipped on macOS.
    if (!plugin && platformOS !== 'macos') {
      try {
        plugin = loaders ? loaders.loadLegacy() : require('posthog-react-native-session-replay')
      } catch {}

      // Always visible (not gated on debug): it resolves at import, before any client or logger exists.
      if (plugin && !legacyPluginWarned) {
        legacyPluginWarned = true
        console.warn(
          '[PostHog] posthog-react-native-session-replay is deprecated and no longer receives native SDK updates. ' +
            'Replace it with @posthog/react-native-plugin.'
        )
      }
    }
  }

  return { plugin, version }
}

const optionalPlugin = resolveOptionalPlugin(Platform.OS)

export const OptionalReactNativePlugin = optionalPlugin.plugin

// Resolved version of the loaded native plugin. It is logged next to the replay
// config so a stale plugin, which silently ignores newer options such as sampleRate,
// is visible in a debug log.
export const OptionalReactNativePluginVersion = optionalPlugin.version
