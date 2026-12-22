package com.posthogreactnativeplugin

import android.content.Context
import android.util.Log
import androidx.startup.Initializer
import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import com.posthog.PostHogOkHttpInterceptor
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import java.io.File
import java.lang.reflect.Field
import java.lang.reflect.Modifier
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Puts the network interceptor on the client `OkHttpClientProvider` builds. Runs through
 * `androidx.startup` before `Application.onCreate`, so the factory is set before React Native
 * creates its first client.
 */
internal class PostHogNetworkInstallInitializer : Initializer<Unit> {
  override fun create(context: Context) {
    try {
      val appContext = context.applicationContext ?: context
      installClientFactoryHookOnce(defaultClientBuilderWithSharedCache(cacheDir = { appContext.cacheDir }))
    } catch (e: Throwable) {
      Log.w(PosthogReactNativePluginModule.POSTHOG_TAG, "Network recording initializer failed: $e")
    }
  }

  override fun dependencies(): List<Class<out Initializer<*>>> = emptyList()
}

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
private val clientBuilderHookInstalled = AtomicBoolean(false)
private val clientFactoryHookInstalled = AtomicBoolean(false)

private const val CLIENT_BUILDER_FIELD = "customClientBuilder"

// `sFactory` in older React Native versions.
private val CLIENT_FACTORY_FIELDS = listOf("factory", "sFactory")

// Matches React Native's OkHttpClientProvider.createClientBuilder(context) defaults.
private const val HTTP_CACHE_DIR = "http-cache"
private const val HTTP_CACHE_SIZE_BYTES = 10L * 1024L * 1024L

internal fun Class<*>.staticField(name: String): Field = getDeclaredField(name).apply { isAccessible = true }

internal fun defaultClientBuilderWithSharedCache(
  cacheDir: () -> File?,
  baseBuilder: () -> OkHttpClient.Builder = OkHttpClientProvider::createClientBuilder,
): () -> OkHttpClient.Builder {
  // Share one Cache across clients built by our wrapped factory so multiple clients don't open
  // independent OkHttp caches on the same http-cache directory.
  val sharedCache by lazy {
    cacheDir()?.let { dir -> Cache(File(dir, HTTP_CACHE_DIR), HTTP_CACHE_SIZE_BYTES) }
  }
  return {
    baseBuilder().apply {
      sharedCache?.let(::cache)
    }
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

internal fun wrapClientFactory(
  earlier: OkHttpClientFactory?,
  defaultBuilder: () -> OkHttpClient.Builder,
  interceptor: Interceptor,
): OkHttpClientFactory =
  OkHttpClientFactory {
    val builder = earlier?.createNewNetworkModuleClient()?.newBuilder() ?: defaultBuilder()
    builder.addInterceptorOnce(interceptor).build()
  }

internal fun installClientBuilderHookOnce() {
  if (!clientBuilderHookInstalled.compareAndSet(false, true)) return
  installClientBuilderHook(
    // Resolved inside the hook, so a missing class is a logged failure and not a throw.
    readField = { NetworkingModule::class.java.staticField(it) },
    setBuilder = { NetworkingModule.setCustomClientBuilder(it) },
  )
}

internal fun installClientFactoryHookOnce(defaultBuilder: () -> OkHttpClient.Builder) {
  if (!clientFactoryHookInstalled.compareAndSet(false, true)) return
  installClientFactoryHook(
    readField = { OkHttpClientProvider::class.java.staticField(it) },
    setFactory = { OkHttpClientProvider.setOkHttpClientFactory(it) },
    defaultBuilder = defaultBuilder,
  )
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

internal fun installClientFactoryHook(
  readField: (String) -> Field,
  setFactory: (OkHttpClientFactory) -> Unit,
  defaultBuilder: () -> OkHttpClient.Builder,
  interceptor: () -> Interceptor = PosthogReactNativePlugin::networkInterceptor,
  log: NetworkInstallLog = AndroidNetworkInstallLog,
): Boolean =
  try {
    val (name, field) =
      CLIENT_FACTORY_FIELDS.firstNotNullOfOrNull { name -> runCatching { name to readField(name) }.getOrNull() }
        ?: throw NoSuchFieldException(CLIENT_FACTORY_FIELDS.joinToString(" or "))
    val earlier = field.readStatic(OkHttpClientFactory::class.java)
    setFactory(wrapClientFactory(earlier, defaultBuilder, interceptor()))
    log.installed("Network recording installed through OkHttpClientProvider.$name.")
    true
  } catch (e: Throwable) {
    log.failed("Network recording not installed through OkHttpClientProvider: $e")
    false
  }

private fun <T> Field.readStatic(type: Class<T>): T? {
  require(Modifier.isStatic(modifiers) && type.isAssignableFrom(this.type)) { "unexpected field $this" }
  return type.cast(get(null))
}
