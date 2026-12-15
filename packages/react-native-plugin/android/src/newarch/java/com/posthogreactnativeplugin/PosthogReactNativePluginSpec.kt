package com.posthogreactnativeplugin

// The New Architecture base class: the TurboModule spec React Native codegen generates from
// src/NativePosthogReactNativePlugin.ts. An alias, not a subclass: with bridgeless mode off,
// JavaModuleWrapper reads methods from the module's immediate superclass.
typealias PosthogReactNativePluginSpec = NativePosthogReactNativePluginSpec
