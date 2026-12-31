package com.posthogreactnativeplugin

import android.content.Context
import android.content.ContextWrapper
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.PostHogOkHttpInterceptor
import com.posthog.android.PostHogAndroidConfig
import com.posthog.internal.PostHogMemoryPreferences
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.lang.reflect.Field
import java.util.UUID

class NetworkInstallTest {
  @get:Rule
  val tempFolder = TemporaryFolder()

  private class Marker : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response = chain.proceed(chain.request())
  }

  private class RecordingLog : NetworkInstallLog {
    val installed = mutableListOf<String>()
    val failed = mutableListOf<String>()

    override fun installed(message: String) {
      installed += message
    }

    override fun failed(message: String) {
      failed += message
    }
  }

  // Stand-in for the React Native static, read through the same reflection.
  private object BuilderFields {
    @JvmField var customClientBuilder: CustomClientBuilder? = null
  }

  private object WrongTypeFields {
    @JvmField var customClientBuilder: String? = "not a builder"
  }

  private class InstanceFields {
    @JvmField var customClientBuilder: CustomClientBuilder? = null
  }

  private val forwarder = Marker()
  private val log = RecordingLog()

  @After
  fun tearDown() {
    BuilderFields.customClientBuilder = null
    PostHog.close()
    PosthogReactNativePlugin.ownConfig = null
    PosthogReactNativePlugin.appContext = null
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true
  }

  private fun installBuilderHook(readField: (String) -> Field): CustomClientBuilder? {
    var installed: CustomClientBuilder? = null
    installClientBuilderHook(readField, { installed = it }, { forwarder }, log)
    return installed
  }

  @Test
  fun `the builder hook adds the forwarder once`() {
    val hook = installBuilderHook(BuilderFields::class.java::staticField)!!
    val builder = OkHttpClient.Builder()

    hook.apply(builder)
    hook.apply(builder)

    assertEquals(listOf<Interceptor>(forwarder), builder.interceptors())
    assertTrue(builder.interceptors().none { it is PostHogOkHttpInterceptor })
  }

  @Test
  fun `the builder hook runs an earlier builder first`() {
    val marker = Marker()
    BuilderFields.customClientBuilder = CustomClientBuilder { it.addInterceptor(marker) }
    val hook = installBuilderHook(BuilderFields::class.java::staticField)!!
    val builder = OkHttpClient.Builder()

    hook.apply(builder)

    assertEquals(listOf(marker, forwarder), builder.interceptors())
  }

  @Test
  fun `the builder hook logs the field it installed through`() {
    installBuilderHook(BuilderFields::class.java::staticField)

    assertEquals(1, log.installed.size)
    assertTrue(log.installed[0].contains("NetworkingModule.customClientBuilder"))
    assertTrue(log.failed.isEmpty())
  }

  @Test
  fun `customClientBuilder resolves on the React Native NetworkingModule class the plugin builds against`() {
    assertTrue(installBuilderHook(NetworkingModule::class.java::staticField) != null)
    assertTrue(log.failed.isEmpty())
  }

  @Test
  fun `a field that can't be read installs nothing and warns once`() {
    val readers: List<(String) -> Field> =
      listOf(
        { throw SecurityException("denied") },
        { name -> throw NoSuchFieldException(name) },
        WrongTypeFields::class.java::staticField,
        InstanceFields::class.java::staticField,
      )
    for (reader in readers) {
      val failure = RecordingLog()
      var set = false

      assertFalse(installClientBuilderHook(reader, { set = true }, { forwarder }, failure))

      assertFalse(set)
      assertEquals(1, failure.failed.size)
      assertTrue(failure.installed.isEmpty())
    }
  }

  @Test
  fun `networkInterceptor returns the forwarder the builder hook installs`() {
    val interceptor = PosthogReactNativePlugin.networkInterceptor()
    assertSame(interceptor, PosthogReactNativePlugin.networkInterceptor())
    assertSame(PosthogReactNativePlugin.networkForwarder, interceptor)

    var builderHook: CustomClientBuilder? = null
    installClientBuilderHook(BuilderFields::class.java::staticField, { builderHook = it }, log = log)

    val builder = OkHttpClient.Builder()
    builderHook!!.apply(builder)
    assertEquals(listOf(interceptor), builder.interceptors())
  }

  @Test
  fun `the replay config sets network capture, on when omitted`() {
    val cases = listOf(JavaOnlyMap.of("captureNetworkTelemetry", false) to false, JavaOnlyMap.of("captureNetworkTelemetry", true) to true, JavaOnlyMap() to true, null to true)
    for ((sdkReplayConfig, expected) in cases) {
      PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = !expected

      PostHogAndroidConfig("phc_test", "https://us.i.posthog.com").applySessionReplayConfig(true, sdkReplayConfig, null)

      assertEquals(expected, PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
    }
  }

  @Test
  fun `a reload that adopts the running instance applies its own network capture value`() {
    val config = PostHogAndroidConfig("phc_test", "https://us.i.posthog.com")
    config.applySessionReplayConfig(true, JavaOnlyMap.of("captureNetworkTelemetry", false), null)

    config.applySessionReplayConfig(true, JavaOnlyMap(), null)
    assertTrue(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)

    config.applySessionReplayConfig(false, JavaOnlyMap.of("captureNetworkTelemetry", false), null)
    assertFalse(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
  }

  @Test
  fun `a client that already holds a PostHogOkHttpInterceptor does not also get the forwarder`() {
    val existing = PostHogOkHttpInterceptor(true)
    BuilderFields.customClientBuilder = CustomClientBuilder { it.addInterceptor(existing) }
    val builderHook = installBuilderHook(BuilderFields::class.java::staticField)!!
    val builder = OkHttpClient.Builder()
    builderHook.apply(builder)
    assertEquals(listOf<Interceptor>(existing), builder.interceptors())
  }

  @Test
  fun `a custom builder that adds PostHogOkHttpInterceptor removes a forwarder already on the builder`() {
    val existing = PostHogOkHttpInterceptor(true)
    BuilderFields.customClientBuilder = CustomClientBuilder { it.addInterceptor(existing) }
    val builderHook = installBuilderHook(BuilderFields::class.java::staticField)!!

    val builder = OkHttpClient.Builder().addInterceptor(forwarder)
    builderHook.apply(builder)

    assertEquals(listOf<Interceptor>(existing), builder.interceptors())
  }

  @Test
  fun `package registration installs the client builder hook eagerly`() {
    val field = NetworkingModule::class.java.staticField("customClientBuilder")
    val previous = field.get(null)
    try {
      field.set(null, null)
      resetClientBuilderHookForTesting()

      PosthogReactNativePluginPackage().getReactModuleInfoProvider()
      val installed = field.get(null) as? CustomClientBuilder
      assertNotNull(installed)

      val builder = OkHttpClient.Builder().also(installed!!::apply)
      assertEquals(listOf(PosthogReactNativePlugin.networkInterceptor()), builder.interceptors())

      // Repeated registration is a no-op and keeps the same wrapper.
      PosthogReactNativePluginPackage().getReactModuleInfoProvider()
      assertSame(installed, field.get(null))
    } finally {
      field.set(null, previous)
      resetClientBuilderHookForTesting()
    }
  }

  @Test
  fun `module initialize re-wraps when customClientBuilder is overwritten after package registration`() {
    val builderField = NetworkingModule::class.java.staticField("customClientBuilder")
    val previousBuilder = builderField.get(null)
    try {
      builderField.set(null, null)
      resetClientBuilderHookForTesting()

      PosthogReactNativePluginPackage().getReactModuleInfoProvider()
      val wrapperA = builderField.get(null) as? CustomClientBuilder
      assertNotNull(wrapperA)

      val marker = Marker()
      var laterBuilderRan = false
      val laterBuilder =
        CustomClientBuilder { builder ->
          laterBuilderRan = true
          builder.addInterceptor(marker)
        }
      NetworkingModule.setCustomClientBuilder(laterBuilder)

      val appContext = ContextWrapper(null)
      val reactContext =
        object : BridgeReactContext(ContextWrapper(null)) {
          override fun getApplicationContext(): Context = appContext
        }
      val module = PosthogReactNativePluginModule(reactContext)
      module.initialize()
      // For apps that removed the plugin's initializer.
      assertSame(appContext, PosthogReactNativePlugin.appContext)
      val wrapperB = builderField.get(null) as? CustomClientBuilder
      assertNotNull(wrapperB)
      assertNotSame(wrapperA, wrapperB)
      assertNotSame(laterBuilder, wrapperB)

      val client = OkHttpClient.Builder().also(wrapperB!!::apply).build()
      assertTrue(laterBuilderRan)
      assertEquals(listOf(marker, PosthogReactNativePlugin.networkInterceptor()), client.interceptors)

      // Calling initialize() again without an overwrite keeps the exact same wrapper reference.
      module.initialize()
      assertSame(wrapperB, builderField.get(null))
    } finally {
      builderField.set(null, previousBuilder)
      resetClientBuilderHookForTesting()
    }
  }

  @Test
  fun `package registration and installClientBuilderHookOnce leave OkHttpClientProvider factory and cache policy untouched`() {
    val builderField = NetworkingModule::class.java.staticField("customClientBuilder")
    val factoryField = OkHttpClientProvider::class.java.staticField("factory")
    val previousBuilder = builderField.get(null)
    val previousFactory = factoryField.get(null)
    val cacheRoot = tempFolder.newFolder("rn-http-cache")
    val context =
      object : ContextWrapper(null) {
        override fun getCacheDir(): File = cacheRoot
      }
    var contextCache: Cache? = null
    try {
      builderField.set(null, null)
      factoryField.set(null, null)
      resetClientBuilderHookForTesting()

      PosthogReactNativePluginPackage().getReactModuleInfoProvider()
      installClientBuilderHookOnce()

      assertNull(factoryField.get(null))

      val contextFreeClient = OkHttpClientProvider.createClient()
      assertNull(contextFreeClient.cache)
      assertTrue(contextFreeClient.interceptors.none { it === PosthogReactNativePlugin.networkInterceptor() })

      val contextClient = OkHttpClientProvider.createClient(context)
      contextCache = contextClient.cache
      assertNotNull(contextCache)
      assertEquals(File(cacheRoot, "http-cache"), contextCache!!.directory)
      assertEquals(10L * 1024L * 1024L, contextCache.maxSize())
      assertTrue(contextClient.interceptors.none { it === PosthogReactNativePlugin.networkInterceptor() })

      val appFactory = OkHttpClientFactory { OkHttpClient.Builder().build() }
      OkHttpClientProvider.setOkHttpClientFactory(appFactory)
      builderField.set(null, null)
      resetClientBuilderHookForTesting()

      PosthogReactNativePluginPackage().getReactModuleInfoProvider()
      installClientBuilderHookOnce()

      assertSame(appFactory, factoryField.get(null))
    } finally {
      contextCache?.close()
      builderField.set(null, previousBuilder)
      factoryField.set(null, previousFactory)
      resetClientBuilderHookForTesting()
    }
  }

  @Test
  fun `an instance the app set up natively takes the JS network capture value`() {
    PostHog.setup(
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )

    PosthogReactNativePluginModule(BridgeReactContext(ContextWrapper(null))).adoptRunningInstance(
      sessionId = UUID.randomUUID(),
      distinctId = PostHog.distinctId(),
      anonymousId = PostHog.getAnonymousId(),
      optOut = null,
      sdkVersion = "",
      preloadFeatureFlags = false,
      sessionReplayEnabled = true,
      sdkReplayConfig = JavaOnlyMap.of("captureNetworkTelemetry", false),
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      pushConfig = null,
    )

    assertFalse(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
  }

  @Test
  fun `an instance created by early setup takes the JS network capture value on adopt`() {
    val earlyConfig =
      buildEarlyConfig(mapOf("com.posthog.posthog.PROJECT_TOKEN" to "phc_test", "com.posthog.posthog.POSTHOG_HOST" to "http://localhost:1"))!!.apply {
        cachePreferences = PostHogMemoryPreferences()
      }
    PostHog.setup(earlyConfig)
    PosthogReactNativePlugin.ownConfig = earlyConfig

    val module = PosthogReactNativePluginModule(BridgeReactContext(ContextWrapper(null)))
    module.adoptRunningInstance(
      sessionId = UUID.randomUUID(),
      distinctId = PostHog.distinctId(),
      anonymousId = PostHog.getAnonymousId(),
      optOut = null,
      sdkVersion = "5.5.0",
      preloadFeatureFlags = false,
      sessionReplayEnabled = true,
      sdkReplayConfig = JavaOnlyMap.of("captureNetworkTelemetry", false),
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      pushConfig = null,
    )
    assertFalse(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)

    module.adoptRunningInstance(
      sessionId = UUID.randomUUID(),
      distinctId = PostHog.distinctId(),
      anonymousId = PostHog.getAnonymousId(),
      optOut = null,
      sdkVersion = "5.5.0",
      preloadFeatureFlags = false,
      sessionReplayEnabled = true,
      sdkReplayConfig = JavaOnlyMap.of("captureNetworkTelemetry", true),
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      pushConfig = null,
    )
    assertTrue(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
  }
}
