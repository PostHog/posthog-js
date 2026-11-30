package com.posthogreactnativeplugin

import com.facebook.react.bridge.ReactApplicationContext

// The New Architecture base class: the TurboModule spec React Native codegen generates from
// src/NativePosthogReactNativePlugin.ts.
abstract class PosthogReactNativePluginSpec(
  reactContext: ReactApplicationContext,
) : NativePosthogReactNativePluginSpec(reactContext)
