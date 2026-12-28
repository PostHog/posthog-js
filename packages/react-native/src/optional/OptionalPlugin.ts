import { Platform } from 'react-native'

// Optional native dependency; resolved at runtime via require()/try-catch below.
import type PostHogReactNativePlugin from '@posthog/react-native-plugin'

/**
 * The `@posthog/react-native-plugin` 3.x API.
 */
export type PostHogReactNativePluginExtended = typeof PostHogReactNativePlugin & {
  // Added after 3.0, so an installed plugin can lack it.
  turnOffNetworkRecording?: (projectToken: string, host: string) => Promise<boolean>
}

export type OptionalPluginLoaders = {
  loadPrimary: () => PostHogReactNativePluginExtended
  loadPrimaryVersion: () => string | undefined
}

export const resolveOptionalPlugin = (
  platformOS: string,
  loaders?: OptionalPluginLoaders
): { plugin: PostHogReactNativePluginExtended | undefined; version: string | undefined; rejected: boolean } => {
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
  }

  // An unreadable version falls back to checking for the 3.0 methods.
  const major = Number(version?.match(/^(\d+)\./)?.[1])
  const tooOld = Number.isNaN(major)
    ? typeof plugin?.setAppLanguage !== 'function' || typeof plugin?.gzip !== 'function'
    : major < 3
  if (plugin && tooOld) {
    console.warn(
      `[PostHog] posthog-react-native ignores the installed @posthog/react-native-plugin ${version ?? 'older than 3.0'}, so session replay ` +
        'and other native features are off. Upgrade to @posthog/react-native-plugin 3.0.0 or later and rebuild your app.'
    )
    return { plugin: undefined, version: undefined, rejected: true }
  }

  return { plugin, version, rejected: false }
}

const optionalPlugin = resolveOptionalPlugin(Platform.OS)

export const OptionalReactNativePlugin = optionalPlugin.plugin

// Resolved version of the loaded native plugin. It is logged next to the replay
// config so a stale plugin, which silently ignores newer options such as sampleRate,
// is visible in a debug log.
export const OptionalReactNativePluginVersion = optionalPlugin.version

// True when an installed plugin older than 3.0 was ignored, which resolveOptionalPlugin has already warned about.
export const OptionalReactNativePluginRejected = optionalPlugin.rejected
