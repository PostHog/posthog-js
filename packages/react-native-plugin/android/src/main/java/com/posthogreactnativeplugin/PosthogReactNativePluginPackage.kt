package com.posthogreactnativeplugin

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class PosthogReactNativePluginPackage : BaseReactPackage() {
  override fun getModule(
    name: String,
    reactContext: ReactApplicationContext,
  ): NativeModule? =
    if (name == PosthogReactNativePluginModule.NAME) PosthogReactNativePluginModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider {
    // Install before NetworkingModule builds its first request; initialize() runs lazily on first JS call.
    installClientBuilderHookOnce()
    return ReactModuleInfoProvider {
      mapOf(
        PosthogReactNativePluginModule.NAME to
          ReactModuleInfo(
            PosthogReactNativePluginModule.NAME,
            PosthogReactNativePluginModule::class.java.name,
            false,
            false,
            false,
            ReactModuleInfo.classIsTurboModule(PosthogReactNativePluginModule::class.java),
          ),
      )
    }
  }
}
