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
import java.lang.ref.WeakReference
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
      installClientFactoryHookOnce(cacheDir = { appContext.cacheDir })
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
private val clientBuilderHookLock = Any()
private var installedClientBuilder: CustomClientBuilder? = null
private val clientFactoryHookInstalled = AtomicBoolean(false)

@Volatile
private var installedDefaultFactoryCache: DefaultFactoryCache? = null

private const val CLIENT_BUILDER_FIELD = "customClientBuilder"

// `sFactory` in older React Native versions.
private val CLIENT_FACTORY_FIELDS = listOf("factory", "sFactory")

// Matches React Native's OkHttpClientProvider.createClientBuilder(context) defaults.
private const val HTTP_CACHE_DIR = "http-cache"
private const val HTTP_CACHE_SIZE_BYTES = 10L * 1024L * 1024L

internal fun Class<*>.staticField(name: String): Field = getDeclaredField(name).apply { isAccessible = true }

internal class DefaultFactoryCache(
  factory: OkHttpClientFactory,
  private val readCurrentFactory: () -> OkHttpClientFactory?,
  cacheDir: () -> File?,
) {
  private val factoryRef = WeakReference(factory)

  // Share one Cache across NetworkingModule builders so they don't open independent OkHttp
  // caches on the same http-cache directory, while context-free OkHttpClientProvider callers
  // stay uncached.
  private val sharedCache by lazy {
    runCatching {
      cacheDir()?.let { dir -> Cache(File(dir, HTTP_CACHE_DIR), HTTP_CACHE_SIZE_BYTES) }
    }.getOrNull()
  }

  fun cacheIfActive(): Cache? {
    val installed = factoryRef.get() ?: return null
    return if (readCurrentFactory() === installed) sharedCache else null
  }
}

private fun readFactoryField(readField: (String) -> Field): Pair<String, Field> =
  CLIENT_FACTORY_FIELDS.firstNotNullOfOrNull { name -> runCatching { name to readField(name) }.getOrNull() }
    ?: throw NoSuchFieldException(CLIENT_FACTORY_FIELDS.joinToString(" or "))

internal fun defaultHttpCache(): Cache? = installedDefaultFactoryCache?.cacheIfActive()

internal fun resetDefaultFactoryCacheForTesting() {
  installedDefaultFactoryCache = null
}

internal fun resetClientBuilderHookForTesting() {
  synchronized(clientBuilderHookLock) {
    installedClientBuilder = null
  }
}

private val builderCacheField: Field? by lazy {
  runCatching {
    OkHttpClient.Builder::class.java.declaredFields
      .singleOrNull { it.type == Cache::class.java }
      ?.apply { isAccessible = true }
  }.getOrNull()
}

internal fun OkHttpClient.Builder.hasNoCache(): Boolean =
  builderCacheField?.let { field -> runCatching { field.get(this) == null }.getOrDefault(false) } ?: false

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
  defaultCache: () -> Cache? = { null },
): CustomClientBuilder =
  CustomClientBuilder { builder ->
    // Only attach our shared cache when the builder has none, and before earlier so an app's
    // CustomClientBuilder can still override or clear it.
    if (builder.hasNoCache()) {
      defaultCache()?.let(builder::cache)
    }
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

internal fun installClientFactoryHookOnce(cacheDir: () -> File?) {
  if (!clientFactoryHookInstalled.compareAndSet(false, true)) return
  installClientFactoryHook(
    readField = { OkHttpClientProvider::class.java.staticField(it) },
    setFactory = { OkHttpClientProvider.setOkHttpClientFactory(it) },
    defaultBuilder = OkHttpClientProvider::createClientBuilder,
    cacheDir = cacheDir,
  )
}

internal fun installClientBuilderHook(
  readField: (String) -> Field,
  setBuilder: (CustomClientBuilder) -> Unit,
  interceptor: () -> Interceptor = PosthogReactNativePlugin::networkInterceptor,
  log: NetworkInstallLog = AndroidNetworkInstallLog,
  defaultCache: () -> Cache? = { defaultHttpCache() },
): Boolean =
  try {
    val earlier = readField(CLIENT_BUILDER_FIELD).readStatic(CustomClientBuilder::class.java)
    setBuilder(wrapClientBuilder(earlier, interceptor(), defaultCache))
    log.installed("Network recording installed through NetworkingModule.$CLIENT_BUILDER_FIELD.")
    true
  } catch (e: Throwable) {
    log.failed("Network recording not installed through NetworkingModule.$CLIENT_BUILDER_FIELD: $e")
    false
  }

internal fun installClientFactoryHook(
  readField: (String) -> Field,
  setFactory: (OkHttpClientFactory) -> Unit,
  defaultBuilder: () -> OkHttpClient.Builder = OkHttpClientProvider::createClientBuilder,
  interceptor: () -> Interceptor = PosthogReactNativePlugin::networkInterceptor,
  log: NetworkInstallLog = AndroidNetworkInstallLog,
  cacheDir: (() -> File?)? = null,
  onDefaultFactoryInstalled: (DefaultFactoryCache?) -> Unit = { installedDefaultFactoryCache = it },
): Boolean =
  try {
    val (name, field) = readFactoryField(readField)
    val earlier = field.readStatic(OkHttpClientFactory::class.java)
    val wrapped = wrapClientFactory(earlier, defaultBuilder, interceptor())
    setFactory(wrapped)
    onDefaultFactoryInstalled(
      if (earlier == null && cacheDir != null) {
        DefaultFactoryCache(
          factory = wrapped,
          readCurrentFactory = { runCatching { field.readStatic(OkHttpClientFactory::class.java) }.getOrNull() },
          cacheDir = cacheDir,
        )
      } else {
        null
      },
    )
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
