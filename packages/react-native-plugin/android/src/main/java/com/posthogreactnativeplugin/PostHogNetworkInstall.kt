package com.posthogreactnativeplugin

import android.util.Log
import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import com.posthog.PostHogOkHttpInterceptor
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import java.lang.reflect.Field
import java.lang.reflect.Modifier

internal interface NetworkInstallLog {
  fun installed(message: String)

  fun failed(message: String)
}

internal object AndroidNetworkInstallLog : NetworkInstallLog {
  override fun installed(message: String) {
    Log.d(PosthogReactNativePluginModule.POSTHOG_TAG, message)
  }

  override fun failed(message: String) {
    Log.w(PosthogReactNativePluginModule.POSTHOG_TAG, message)
  }
}

// A JS reload creates a new module, and initialize() runs again.
private val clientBuilderHookLock = Any()
private var installedClientBuilder: CustomClientBuilder? = null

private const val CLIENT_BUILDER_FIELD = "customClientBuilder"

internal fun Class<*>.staticField(name: String): Field = getDeclaredField(name).apply { isAccessible = true }

internal fun resetClientBuilderHookForTesting() {
  synchronized(clientBuilderHookLock) {
    installedClientBuilder = null
  }
}

internal fun OkHttpClient.Builder.addInterceptorOnce(interceptor: Interceptor): OkHttpClient.Builder {
  if (interceptors().any { it is PostHogOkHttpInterceptor && it !== interceptor }) {
    interceptors().removeAll { it === interceptor }
    return this
  }
  if (interceptors().none { it === interceptor }) {
    addInterceptor(interceptor)
  }
  return this
}

internal fun wrapClientBuilder(
  earlier: CustomClientBuilder?,
  interceptor: Interceptor,
): CustomClientBuilder =
  CustomClientBuilder { builder ->
    earlier?.apply(builder)
    builder.addInterceptorOnce(interceptor)
  }

internal fun installClientBuilderHookOnce() {
  synchronized(clientBuilderHookLock) {
    val readField: (String) -> Field = { NetworkingModule::class.java.staticField(it) }
    val current = runCatching { readField(CLIENT_BUILDER_FIELD).readStatic(CustomClientBuilder::class.java) }.getOrNull()
    if (installedClientBuilder != null && current === installedClientBuilder) return
    var wrapped: CustomClientBuilder? = null
    installClientBuilderHook(
      // Resolved inside the hook, so a missing class is a logged failure and not a throw.
      readField = readField,
      setBuilder = {
        NetworkingModule.setCustomClientBuilder(it)
        wrapped = it
      },
    )
    if (wrapped != null) {
      installedClientBuilder = wrapped
    }
  }
}

internal fun installClientBuilderHook(
  readField: (String) -> Field,
  setBuilder: (CustomClientBuilder) -> Unit,
  interceptor: () -> Interceptor = PosthogReactNativePlugin::networkInterceptor,
  log: NetworkInstallLog = AndroidNetworkInstallLog,
): Boolean =
  try {
    val earlier = readField(CLIENT_BUILDER_FIELD).readStatic(CustomClientBuilder::class.java)
    setBuilder(wrapClientBuilder(earlier, interceptor()))
    log.installed("Network recording installed through NetworkingModule.$CLIENT_BUILDER_FIELD.")
    true
  } catch (e: Throwable) {
    log.failed("Network recording not installed through NetworkingModule.$CLIENT_BUILDER_FIELD: $e")
    false
  }

private fun <T> Field.readStatic(type: Class<T>): T? {
  require(Modifier.isStatic(modifiers) && type.isAssignableFrom(this.type)) { "unexpected field $this" }
  return type.cast(get(null))
}
