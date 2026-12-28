import { TurboModuleRegistry } from 'react-native'
import type { TurboModule } from 'react-native'
import type { UnsafeObject } from 'react-native/Libraries/Types/CodegenTypes'

// Codegen spec for the native module. On the old architecture `TurboModuleRegistry.get`
// returns the bridge module from `NativeModules`.
export interface Spec extends TurboModule {
  setup(sessionId: string, sdkOptions: UnsafeObject, pluginConfig?: UnsafeObject): Promise<void>
  startSession(sessionId: string): Promise<void>
  endSession(): Promise<void>
  isEnabled(): Promise<boolean>
  identify(distinctId: string, anonymousId: string): Promise<void>
  reset(distinctId: string, anonymousId: string): Promise<void>
  startRecording(resumeCurrent: boolean): Promise<void>
  stopRecording(): Promise<void>
  addExceptionStep(message: string, properties?: UnsafeObject): Promise<void>
  captureFatalException(distinctId: string, timestamp: string, properties: UnsafeObject): Promise<void>
  markFatalExceptionHandled(message: string): Promise<void>
  getSessionReplayDebugProperties(): Promise<UnsafeObject>
  // `{ minimumDurationMs: number | null }`: a bare nullable number crashes the old Android bridge on null.
  setSessionReplayMinimumDuration(options: UnsafeObject): Promise<void>
  captureNetworkEvent(request: UnsafeObject, timestampMs: number, stateMeta?: UnsafeObject): Promise<boolean>
  getSessionReplayNetworkState(): Promise<UnsafeObject | null>
  turnOffNetworkRecording(projectToken: string, host: string): Promise<boolean>
  setAppLanguage(language: string | null): Promise<void>
  gzip(payload: string): Promise<string | null>
  registerPushNotificationToken(deviceToken: string, appId: string | null): Promise<void>
  unregisterPushNotificationToken(): Promise<void>
  setOptOut(optOut: boolean): Promise<void>
  capturePushNotificationOpened(properties: UnsafeObject): Promise<void>
  providePushIdentityToken(requestId: string, token: string | null): Promise<void>
  isNativeSetUp(projectToken: string, host: string): Promise<boolean>

  // NativeEventEmitter forwards listener counts to these, which iOS needs to deliver events.
  addListener(eventName: string): void
  removeListeners(count: number): void
}

export default TurboModuleRegistry.get<Spec>('PosthogReactNativePlugin')
