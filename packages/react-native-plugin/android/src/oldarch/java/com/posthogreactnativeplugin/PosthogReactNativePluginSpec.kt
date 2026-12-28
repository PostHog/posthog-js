package com.posthogreactnativeplugin

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReadableMap

// The old architecture base class. Declares the methods of the codegen spec that the New
// Architecture build extends instead, generated from src/NativePosthogReactNativePlugin.ts.
abstract class PosthogReactNativePluginSpec(
  reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {
  abstract fun setup(
    sessionId: String,
    sdkOptions: ReadableMap,
    pluginConfig: ReadableMap?,
    promise: Promise,
  )

  abstract fun startSession(
    sessionId: String,
    promise: Promise,
  )

  abstract fun endSession(promise: Promise)

  abstract fun isEnabled(promise: Promise)

  abstract fun identify(
    distinctId: String,
    anonymousId: String,
    promise: Promise,
  )

  abstract fun reset(
    distinctId: String,
    anonymousId: String,
    promise: Promise,
  )

  abstract fun startRecording(
    resumeCurrent: Boolean,
    promise: Promise,
  )

  abstract fun stopRecording(promise: Promise)

  abstract fun addExceptionStep(
    message: String,
    properties: ReadableMap?,
    promise: Promise,
  )

  abstract fun captureFatalException(
    distinctId: String,
    timestamp: String,
    properties: ReadableMap,
    promise: Promise,
  )

  abstract fun markFatalExceptionHandled(
    message: String?,
    promise: Promise,
  )

  abstract fun getSessionReplayDebugProperties(promise: Promise)

  abstract fun setSessionReplayMinimumDuration(
    options: ReadableMap,
    promise: Promise,
  )

  abstract fun captureNetworkEvent(
    request: ReadableMap,
    timestampMs: Double,
    stateMeta: ReadableMap?,
    promise: Promise,
  )

  abstract fun getSessionReplayNetworkState(promise: Promise)

  abstract fun turnOffNetworkRecording(
    projectToken: String,
    host: String,
    promise: Promise,
  )

  abstract fun setAppLanguage(
    language: String?,
    promise: Promise,
  )

  abstract fun gzip(
    payload: String,
    promise: Promise,
  )

  abstract fun registerPushNotificationToken(
    deviceToken: String?,
    appId: String?,
    promise: Promise,
  )

  abstract fun unregisterPushNotificationToken(promise: Promise)

  abstract fun setOptOut(
    optOut: Boolean,
    promise: Promise,
  )

  abstract fun capturePushNotificationOpened(
    properties: ReadableMap,
    promise: Promise,
  )

  abstract fun providePushIdentityToken(
    requestId: String?,
    token: String?,
    promise: Promise,
  )

  abstract fun isNativeSetUp(
    projectToken: String,
    host: String,
    promise: Promise,
  )

  abstract fun addListener(eventName: String?)

  abstract fun removeListeners(count: Double)
}
