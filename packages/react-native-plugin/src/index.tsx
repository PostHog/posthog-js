import { NativeEventEmitter, Platform } from 'react-native'
import type { EmitterSubscription } from 'react-native'

import NativePosthogReactNativePlugin from './NativePosthogReactNativePlugin'
import type { Spec } from './NativePosthogReactNativePlugin'

const LINKING_ERROR =
  `The package '@posthog/react-native-plugin' doesn't seem to be linked. Make sure: \n\n` +
  Platform.select({ ios: "- You have run 'pod install'\n", default: '' }) +
  '- You rebuilt the app after installing the package\n' +
  '- You are not using Expo Go\n'

const PosthogReactNativePlugin: Spec = NativePosthogReactNativePlugin
  ? NativePosthogReactNativePlugin
  : (new Proxy(
      {},
      {
        get() {
          throw new Error(LINKING_ERROR)
        },
      }
    ) as Spec)

export type PostHogReactNativePluginMap = { [key: string]: any }

/** @internal Used by `posthog-react-native`'s JS network capture. Not part of the public API. */
export type PostHogSessionReplayNetworkMirrorState = 'unknown' | 'known-inactive' | 'active'

/** @internal Used by `posthog-react-native`'s JS network capture. Not part of the public API. */
export interface PostHogSessionReplayNetworkState {
  replayActive: boolean
  explicitlyStopped: boolean
  optedOut?: boolean
  replayActivationGeneration: number
  stopGeneration: number
  lifecycleGeneration: number
  headersDisableGeneration?: number
  bodyDisableGeneration?: number
  remoteNetworkTimingEnabled: boolean
  remoteRecordHeaders: boolean
  remoteRecordBody: boolean
}

/** @internal Used by `posthog-react-native`'s JS network capture. Not part of the public API. */
export interface PostHogCapturedNetworkEventMeta {
  startMirrorState: PostHogSessionReplayNetworkMirrorState
  startReplayActivationGeneration?: number | null
  startStopGeneration?: number | null
  startLifecycleGeneration?: number | null
  startHeadersDisableGeneration?: number | null
  startBodyDisableGeneration?: number | null
  sessionId?: string | null
}

export interface PostHogReactNativePluginSessionReplayConfig {
  enabled?: boolean
  sdkReplayConfig?: PostHogReactNativePluginMap
  decideReplayConfig?: PostHogReactNativePluginMap
}

export interface PostHogReactNativePluginExceptionStepsConfig {
  enabled?: boolean
  maxBytes?: number
}

export interface PostHogReactNativePluginErrorTrackingConfig {
  nativeAutocapture?: boolean
  androidNdkCrashes?: boolean
  exceptionSteps?: PostHogReactNativePluginExceptionStepsConfig
  /**
   * Native drops its report of a fatal JS crash only after {@link markFatalExceptionHandled}
   * marked it. When absent, native drops every fatal JS crash report.
   */
  fatalExceptionMarker?: boolean
}

export interface PostHogReactNativePluginPushConfig {
  capturePushNotificationSubscriptions?: boolean
  capturePushNotificationOpened?: boolean
  /**
   * A provider callback can't cross the bridge, so this only tells native whether to
   * install the bridging provider at all — installing one the host didn't ask for
   * would change how the native SDK handles a 401 on the subscription call.
   * Pair with {@link setPushIdentityProvider} before calling setup().
   */
  pushIdentityProviderEnabled?: boolean
}

export interface PostHogReactNativePluginRageClickConfig {
  enabled?: boolean
  minimumTapCount?: number
  thresholdPoints?: number
  timeoutInterval?: number
}

export interface PostHogReactNativePluginConfig {
  sessionReplay?: PostHogReactNativePluginSessionReplayConfig
  errorTracking?: PostHogReactNativePluginErrorTrackingConfig
  push?: PostHogReactNativePluginPushConfig
  rageClick?: PostHogReactNativePluginRageClickConfig
}

/** @internal Used by `posthog-react-native`. Not part of the public API. */
export interface PostHogReactNativePluginSetupResult {
  /** `false` on iOS when app code set PostHog up, so the JS network capture options have no effect. */
  networkCaptureApplied?: boolean
  /** `true` when native keeps running for another project, so it took none of this project's identity and settings. */
  projectMismatch?: boolean
  /** With `projectMismatch`, whether network recording is on in the replay of the project that native runs. */
  recordsNetwork?: boolean
}

export function setup(
  sessionId: string,
  sdkOptions: PostHogReactNativePluginMap,
  pluginConfig: PostHogReactNativePluginConfig = {}
): Promise<PostHogReactNativePluginSetupResult | void> {
  return PosthogReactNativePlugin.setup(sessionId, sdkOptions, pluginConfig ?? {})
}

export function startSession(sessionId: string): Promise<void> {
  return PosthogReactNativePlugin.startSession(sessionId)
}

export function endSession(): Promise<void> {
  return PosthogReactNativePlugin.endSession()
}

export function isEnabled(): Promise<boolean> {
  return PosthogReactNativePlugin.isEnabled()
}

/**
 * Sets how long a recording must last before the native recorder sends it, overriding the
 * project's minimum duration. Pass `null` to go back to the project's minimum.
 *
 * Resolves `true` once the native method was called. That does not mean a recorder applied it:
 * native resolves all the same when it has no replay integration to apply it to, when applying it
 * failed (Android logs the error), and on macOS.
 * Resolves `false` without calling native when the native build lacks the method (an OTA-updated
 * JS bundle can run on a native build that predates it) or the plugin is not linked.
 *
 * @internal Used by `posthog-react-native`'s session replay trigger groups. Not part of the public API.
 */
export async function setSessionReplayMinimumDuration(minimumDurationMs: number | null): Promise<boolean> {
  try {
    if (!PosthogReactNativePlugin.setSessionReplayMinimumDuration) {
      return false
    }
  } catch {
    // An unlinked plugin throws on every property read.
    return false
  }
  await PosthogReactNativePlugin.setSessionReplayMinimumDuration({ minimumDurationMs })
  return true
}

export function identify(distinctId: string, anonymousId: string): Promise<void> {
  return PosthogReactNativePlugin.identify(distinctId, anonymousId)
}

/**
 * Resets the native SDK's identity on logout. Unlike {@link identify}, this calls the native
 * SDK's own `reset()`, which unregisters the logged-out user's push subscription and
 * re-registers it under the new anonymous id.
 */
export function reset(distinctId: string, anonymousId: string): Promise<void> {
  return PosthogReactNativePlugin.reset(distinctId, anonymousId)
}

export function startRecording(resumeCurrent: boolean): Promise<void> {
  return PosthogReactNativePlugin.startRecording(resumeCurrent)
}

export function stopRecording(): Promise<void> {
  return PosthogReactNativePlugin.stopRecording()
}

export function addExceptionStep(message: string, properties?: PostHogReactNativePluginMap): Promise<void> {
  return PosthogReactNativePlugin.addExceptionStep(message, properties ?? {})
}

/**
 * Captures a fatal JS exception through the embedded native SDK.
 *
 * The JS layer has already run `before_send` and built the final payload. Native captures it
 * as a `$exception` with `$exception_level: "fatal"`, which both native SDKs write to their
 * own disk queue synchronously before returning — durability the JS event queue cannot offer
 * while AsyncStorage is still draining. Native then owns delivery, retry and the relaunch
 * flush, so nothing needs recovering on the next launch.
 *
 * `timestamp` is an ISO-8601 UTC string (`Date#toISOString`). The promise rejects if the
 * capture did not happen, because the JS caller drops its own copy of the event when this
 * path is taken.
 *
 * @internal Used by `posthog-react-native`'s fatal handler. Not part of the public API.
 */
export function captureFatalException(
  distinctId: string,
  timestamp: string,
  properties: PostHogReactNativePluginMap
): Promise<void> {
  return PosthogReactNativePlugin.captureFatalException(distinctId, timestamp, properties)
}

/**
 * Records that the JS fatal handler saw a crash before React Native turns it into a native one.
 * Native error tracking drops its own report of a fatal JS error only when the report's message
 * is `message` (the first 80 characters of the `<name>: <message>` text React Native reports), so
 * fatals that never reach the JS handler (such as React render errors) are still reported.
 *
 * @internal Used by `posthog-react-native`'s fatal handler. Not part of the public API.
 */
export function markFatalExceptionHandled(message: string): Promise<void> {
  // An OTA-updated JS bundle can run on a native build that predates this method. That build
  // drops every fatal JS report natively, so there is nothing to mark.
  if (typeof PosthogReactNativePlugin.markFatalExceptionHandled !== 'function') {
    return Promise.resolve()
  }
  return PosthogReactNativePlugin.markFatalExceptionHandled(message)
}

/**
 * Returns the native SDK's session-replay debug map (`$recording_status`, `$sdk_debug_replay_*`).
 *
 * @internal Used by `posthog-react-native`'s debug properties. Not part of the public API.
 */
export function getSessionReplayDebugProperties(): Promise<PostHogReactNativePluginMap> {
  // An OTA-updated JS bundle can run on a native build that predates this method; an empty
  // map keeps the JS-only fallback instead of a warning on every refresh.
  if (typeof PosthogReactNativePlugin.getSessionReplayDebugProperties !== 'function') {
    return Promise.resolve({})
  }
  return PosthogReactNativePlugin.getSessionReplayDebugProperties()
}

/**
 * Returns `true` when the linked native build implements the session replay network capture
 * bridge methods (`captureNetworkEvent` and `getSessionReplayNetworkState`). Returns `false`
 * when an OTA-updated JS bundle runs on an older native build or when the plugin is not linked.
 *
 * @internal Used by `posthog-react-native`'s JS network capture. Not part of the public API.
 */
export function isReplayNetworkCaptureSupported(): boolean {
  try {
    if (
      typeof PosthogReactNativePlugin.captureNetworkEvent !== 'function' ||
      typeof PosthogReactNativePlugin.getSessionReplayNetworkState !== 'function'
    ) {
      return false
    }
    return true
  } catch {
    // An unlinked plugin throws on every property read.
    return false
  }
}

/**
 * Hands a cleaned `rrweb/network@1` request record from JS to the native SDK for synchronous
 * gate/generation validation and replay queueing. Resolves `false` when dropped, when the native
 * build predates this method, or when the plugin is not linked.
 *
 * @internal Used by `posthog-react-native`'s JS network capture. Not part of the public API.
 */
export async function captureNetworkEvent(
  request: PostHogReactNativePluginMap,
  timestampMs: number,
  stateMeta?: PostHogCapturedNetworkEventMeta
): Promise<boolean> {
  try {
    if (typeof PosthogReactNativePlugin.captureNetworkEvent !== 'function') {
      return false
    }
    return (await PosthogReactNativePlugin.captureNetworkEvent(request, timestampMs, stateMeta ?? {})) === true
  } catch {
    return false
  }
}

/**
 * Reads the native SDK's current session replay network capture state and generation counters.
 * Resolves `null` when native is not set up, when the build predates this method, or when unlinked.
 *
 * @internal Used by `posthog-react-native`'s JS network capture mirror. Not part of the public API.
 */
export async function getSessionReplayNetworkState(): Promise<PostHogSessionReplayNetworkState | null> {
  try {
    if (typeof PosthogReactNativePlugin.getSessionReplayNetworkState !== 'function') {
      return null
    }
    const raw = await PosthogReactNativePlugin.getSessionReplayNetworkState()
    if (!raw || typeof raw !== 'object') {
      return null
    }
    return raw as PostHogSessionReplayNetworkState
  } catch {
    return null
  }
}

/**
 * Turns native session replay network recording off, whichever project native runs, without starting or stopping the
 * recording. Resolves `true` when it is off. Resolves `false` when native is not set up (on Android it is then off for a
 * later setup by app code), on iOS when app code set PostHog up, when the build predates this method, and when unlinked.
 *
 * @internal Used by `posthog-react-native`'s JS network capture. Not part of the public API.
 */
export async function turnOffNetworkRecording(): Promise<boolean> {
  try {
    if (typeof PosthogReactNativePlugin.turnOffNetworkRecording !== 'function') {
      return false
    }
    return (await PosthogReactNativePlugin.turnOffNetworkRecording()) === true
  } catch {
    return false
  }
}

const REPLAY_NETWORK_STATE_EVENT = 'PostHogSessionReplayNetworkStateChanged'

/**
 * Subscribes to native session replay network capture state pushes.
 * Returns an unsubscribe function (no-op when the native build predates this event or is unlinked).
 *
 * @internal Used by `posthog-react-native`'s JS network capture mirror. Not part of the public API.
 */
export function addSessionReplayNetworkStateListener(
  listener: (state: PostHogSessionReplayNetworkState) => void
): () => void {
  try {
    if (typeof PosthogReactNativePlugin.getSessionReplayNetworkState !== 'function') {
      return () => {}
    }
    const emitter = new NativeEventEmitter(PosthogReactNativePlugin)
    const subscription = emitter.addListener(
      REPLAY_NETWORK_STATE_EVENT,
      (state: PostHogSessionReplayNetworkState | null | undefined) => {
        if (state && typeof state === 'object') {
          listener(state)
        }
      }
    )
    return () => {
      subscription.remove()
    }
  } catch {
    return () => {}
  }
}

/**
 * Sets the language the app displays, which the native SDK sends as `$app_language` on the
 * events it captures itself, such as crashes and push opens. Pass `null` to clear it.
 *
 * The plugin turns off the native SDK's own detection, since React Native apps usually translate
 * in JS, so native events carry no `$app_language` until this is called.
 *
 * @internal Used by `posthog-react-native`'s `setAppLanguage()`. Not part of the public API.
 */
export function setAppLanguage(language: string | null): Promise<void> {
  // An OTA-updated JS bundle can run on a native build that predates this method.
  if (typeof PosthogReactNativePlugin.setAppLanguage !== 'function') {
    return Promise.resolve()
  }
  return PosthogReactNativePlugin.setAppLanguage(language ?? null)
}

/**
 * Gzips `payload` (as UTF-8) off the JS thread and resolves to the result as base64.
 * Resolves to `null` when compression fails or the native build predates this method.
 *
 * @internal Used by `posthog-react-native` to compress capture requests. Not part of the public API.
 */
export function gzip(payload: string): Promise<string | null> {
  // An OTA-updated JS bundle can run on a native build that predates this method.
  if (typeof PosthogReactNativePlugin.gzip !== 'function') {
    return Promise.resolve(null)
  }
  return PosthogReactNativePlugin.gzip(payload).catch(() => null)
}

/**
 * Resolves `true` when the plugin set the native SDK up for `projectToken` and `host`, at launch from
 * Info.plist or AndroidManifest keys or from JS, or would have set it up at launch if JS had run before. Resolves `false` otherwise, when the native build
 * predates this method, and when the plugin is not linked.
 *
 * @internal Used by `posthog-react-native` to set native up even when no JS feature needs it, so native
 * follows JS identity and consent. Not part of the public API.
 */
export async function isNativeSetUp(projectToken: string, host: string): Promise<boolean> {
  try {
    // An OTA-updated JS bundle can run on a native build that predates this method.
    if (typeof PosthogReactNativePlugin.isNativeSetUp !== 'function') {
      return false
    }
    return (await PosthogReactNativePlugin.isNativeSetUp(projectToken, host)) === true
  } catch {
    // An unlinked plugin throws on every property read.
    return false
  }
}

export function registerPushNotificationToken(deviceToken: string, appId: string | null): Promise<void> {
  return PosthogReactNativePlugin.registerPushNotificationToken(deviceToken, appId ?? null)
}

export function unregisterPushNotificationToken(): Promise<void> {
  return PosthogReactNativePlugin.unregisterPushNotificationToken()
}

/**
 * Propagates a runtime consent change to the native SDK, which otherwise only reads the JS
 * opt-out flag at setup() and could auto-register a refreshed push token after optOut().
 */
export function setOptOut(optOut: boolean): Promise<void> {
  return PosthogReactNativePlugin.setOptOut(optOut)
}

export function capturePushNotificationOpened(properties: PostHogReactNativePluginMap): Promise<void> {
  return PosthogReactNativePlugin.capturePushNotificationOpened(properties)
}

/**
 * Mints a signed identity-verification token for a push subscription request.
 * Return null to send the request without an identity token.
 */
export type PostHogPushIdentityProvider = (distinctId: string, appId: string) => Promise<string | null>

const PUSH_IDENTITY_EVENT = 'PostHogPushIdentityRequest'

let pushIdentitySubscription: EmitterSubscription | undefined

/**
 * Installs the JS side of the push identity-provider bridge. The native SDK asks for a
 * token via a `PostHogPushIdentityRequest` event; the reply is routed back with
 * `providePushIdentityToken`, keyed by the request id so late replies are ignored.
 *
 * Install before setup() with `push.pushIdentityProviderEnabled` set, so the native
 * config gets its bridging provider at SDK initialization. Any provider failure
 * degrades to a null token — an unauthenticated request — never a stalled mint.
 */
export function setPushIdentityProvider(provider: PostHogPushIdentityProvider): void {
  pushIdentitySubscription?.remove()
  // Via the proxy, not raw NativeModules: an unlinked module would build an emitter over
  // undefined and throw a generic RN error inside the SDK's init try, taking replay down with it.
  const emitter = new NativeEventEmitter(PosthogReactNativePlugin)
  pushIdentitySubscription = emitter.addListener(
    PUSH_IDENTITY_EVENT,
    async (request: { requestId: string; distinctId: string; appId: string }) => {
      let token: string | null = null
      try {
        const minted = await provider(request.distinctId, request.appId)
        token = typeof minted === 'string' ? minted : null
      } catch (e) {
        // oxlint-disable-next-line no-console
        console.warn(`[PostHog] pushIdentityProvider threw: ${e}. Push subscription will be sent unauthenticated.`)
      }
      try {
        await PosthogReactNativePlugin.providePushIdentityToken(request.requestId, token)
      } catch (e) {
        // oxlint-disable-next-line no-console
        console.warn(`[PostHog] Failed to deliver push identity token to native: ${e}`)
      }
    }
  )
}

export interface PostHogReactNativePluginModule {
  setup: (
    sessionId: string,
    sdkOptions: PostHogReactNativePluginMap,
    pluginConfig?: PostHogReactNativePluginConfig
  ) => Promise<PostHogReactNativePluginSetupResult | void>

  startSession: (sessionId: string) => Promise<void>

  endSession: () => Promise<void>

  isEnabled: () => Promise<boolean>

  setSessionReplayMinimumDuration: (minimumDurationMs: number | null) => Promise<boolean>

  identify: (distinctId: string, anonymousId: string) => Promise<void>

  reset: (distinctId: string, anonymousId: string) => Promise<void>

  startRecording: (resumeCurrent: boolean) => Promise<void>

  stopRecording: () => Promise<void>

  addExceptionStep: (message: string, properties?: PostHogReactNativePluginMap) => Promise<void>

  captureFatalException: (
    distinctId: string,
    timestamp: string,
    properties: PostHogReactNativePluginMap
  ) => Promise<void>

  markFatalExceptionHandled: (message: string) => Promise<void>

  getSessionReplayDebugProperties: () => Promise<PostHogReactNativePluginMap>

  isReplayNetworkCaptureSupported: () => boolean

  captureNetworkEvent: (
    request: PostHogReactNativePluginMap,
    timestampMs: number,
    stateMeta?: PostHogCapturedNetworkEventMeta
  ) => Promise<boolean>

  getSessionReplayNetworkState: () => Promise<PostHogSessionReplayNetworkState | null>

  turnOffNetworkRecording: () => Promise<boolean>

  addSessionReplayNetworkStateListener: (listener: (state: PostHogSessionReplayNetworkState) => void) => () => void

  setAppLanguage: (language: string | null) => Promise<void>

  gzip: (payload: string) => Promise<string | null>

  isNativeSetUp: (projectToken: string, host: string) => Promise<boolean>

  registerPushNotificationToken: (deviceToken: string, appId: string | null) => Promise<void>

  unregisterPushNotificationToken: () => Promise<void>

  setOptOut: (optOut: boolean) => Promise<void>

  capturePushNotificationOpened: (properties: PostHogReactNativePluginMap) => Promise<void>

  setPushIdentityProvider: (provider: PostHogPushIdentityProvider) => void
}

const PostHogReactNativePlugin: PostHogReactNativePluginModule = {
  setup,
  startSession,
  endSession,
  isEnabled,
  setSessionReplayMinimumDuration,
  identify,
  reset,
  startRecording,
  stopRecording,
  addExceptionStep,
  captureFatalException,
  markFatalExceptionHandled,
  getSessionReplayDebugProperties,
  isReplayNetworkCaptureSupported,
  captureNetworkEvent,
  getSessionReplayNetworkState,
  turnOffNetworkRecording,
  addSessionReplayNetworkStateListener,
  setAppLanguage,
  gzip,
  isNativeSetUp,
  registerPushNotificationToken,
  unregisterPushNotificationToken,
  setOptOut,
  capturePushNotificationOpened,
  setPushIdentityProvider,
}

export default PostHogReactNativePlugin
