package com.posthogreactnativeplugin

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
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.lang.reflect.Field
import java.util.UUID
import java.util.concurrent.TimeUnit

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

  // Stand-ins for the React Native statics, read through the same reflection.
  private object BuilderFields {
    @JvmField var customClientBuilder: CustomClientBuilder? = null
  }

  private object FactoryFields {
    @JvmField var factory: OkHttpClientFactory? = null
  }

  private object OldFactoryFields {
    @JvmField var sFactory: OkHttpClientFactory? = null
  }

  private object WrongTypeFields {
    @JvmField var customClientBuilder: String? = "not a builder"

    @JvmField var factory: String? = "not a factory"
  }

  private class InstanceFields {
    @JvmField var customClientBuilder: CustomClientBuilder? = null

    @JvmField var factory: OkHttpClientFactory? = null
  }

  private val forwarder = Marker()
  private val log = RecordingLog()

  @After
  fun tearDown() {
    BuilderFields.customClientBuilder = null
    FactoryFields.factory = null
    OldFactoryFields.sFactory = null
    PostHog.close()
    PosthogReactNativePlugin.ownConfig = null
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true
  }

  private fun OkHttpClient.Builder.count(interceptor: Interceptor) = interceptors().count { it === interceptor }

  private fun installBuilderHook(readField: (String) -> Field): CustomClientBuilder? {
    var installed: CustomClientBuilder? = null
    installClientBuilderHook(readField, { installed = it }, { forwarder }, log)
    return installed
  }

  private fun installFactoryHook(
    readField: (String) -> Field,
    defaultBuilder: () -> OkHttpClient.Builder = { OkHttpClient.Builder() },
  ): OkHttpClientFactory? {
    var installed: OkHttpClientFactory? = null
    installClientFactoryHook(readField, { installed = it }, defaultBuilder, { forwarder }, log)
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
  fun `the factory hook keeps an earlier factory's settings`() {
    val marker = Marker()
    FactoryFields.factory =
      OkHttpClientFactory {
        OkHttpClient.Builder().readTimeout(42, TimeUnit.SECONDS).addInterceptor(marker).build()
      }
    var defaultBuilderCalls = 0
    val factory = installFactoryHook(FactoryFields::class.java::staticField) { OkHttpClient.Builder().also { defaultBuilderCalls++ } }!!

    val client = factory.createNewNetworkModuleClient()

    assertEquals(42_000, client.readTimeoutMillis)
    assertEquals(listOf(marker, forwarder), client.interceptors)
    assertEquals(0, defaultBuilderCalls)
  }

  @Test
  fun `the factory hook starts from the default builder when no factory is set`() {
    var defaultBuilderCalls = 0
    val factory =
      installFactoryHook(FactoryFields::class.java::staticField) {
        defaultBuilderCalls++
        OkHttpClient.Builder().readTimeout(0, TimeUnit.MILLISECONDS)
      }!!

    val client = factory.createNewNetworkModuleClient()

    assertEquals(1, defaultBuilderCalls)
    assertEquals(0, client.readTimeoutMillis)
    assertEquals(listOf<Interceptor>(forwarder), client.interceptors)
  }

  @Test
  fun `a client from the factory gets the forwarder once through both hooks`() {
    val factory = installFactoryHook(FactoryFields::class.java::staticField)!!
    val builderHook = installBuilderHook(BuilderFields::class.java::staticField)!!

    val builder = factory.createNewNetworkModuleClient().newBuilder()
    builderHook.apply(builder)

    assertEquals(1, builder.count(forwarder))
  }

  @Test
  fun `the factory hook falls back to the older field name`() {
    val factory = installFactoryHook(OldFactoryFields::class.java::staticField)

    assertTrue(factory != null)
    assertTrue(log.installed.single().contains("sFactory"))
  }

  @Test
  fun `each hook logs the field it installed through`() {
    installBuilderHook(BuilderFields::class.java::staticField)
    installFactoryHook(FactoryFields::class.java::staticField)

    assertEquals(2, log.installed.size)
    assertTrue(log.installed[0].contains("NetworkingModule.customClientBuilder"))
    assertTrue(log.installed[1].contains("OkHttpClientProvider.factory"))
    assertTrue(log.failed.isEmpty())
  }

  @Test
  fun `both fields resolve on the React Native classes the plugin builds against`() {
    assertTrue(installBuilderHook(NetworkingModule::class.java::staticField) != null)
    assertTrue(installFactoryHook(OkHttpClientProvider::class.java::staticField) != null)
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
      assertFalse(installClientFactoryHook(reader, { set = true }, { OkHttpClient.Builder() }, { forwarder }, failure))

      assertFalse(set)
      assertEquals(2, failure.failed.size)
      assertTrue(failure.installed.isEmpty())
    }
  }

  @Test
  fun `networkInterceptor returns the forwarder both hooks install`() {
    val interceptor = PosthogReactNativePlugin.networkInterceptor()
    assertSame(interceptor, PosthogReactNativePlugin.networkInterceptor())
    assertSame(PosthogReactNativePlugin.networkForwarder, interceptor)

    var builderHook: CustomClientBuilder? = null
    var factory: OkHttpClientFactory? = null
    installClientBuilderHook(BuilderFields::class.java::staticField, { builderHook = it }, log = log)
    installClientFactoryHook(FactoryFields::class.java::staticField, { factory = it }, { OkHttpClient.Builder() }, log = log)

    val builder = OkHttpClient.Builder()
    builderHook!!.apply(builder)
    assertEquals(listOf(interceptor), builder.interceptors())
    assertEquals(listOf(interceptor), factory!!.createNewNetworkModuleClient().interceptors)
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

    FactoryFields.factory = OkHttpClientFactory { OkHttpClient.Builder().addInterceptor(existing).build() }
    val factory = installFactoryHook(FactoryFields::class.java::staticField)!!
    assertEquals(listOf<Interceptor>(existing), factory.createNewNetworkModuleClient().interceptors)
  }

  @Test
  fun `a custom builder that adds PostHogOkHttpInterceptor removes the forwarder inherited from the factory`() {
    val existing = PostHogOkHttpInterceptor(true)
    val factory = installFactoryHook(FactoryFields::class.java::staticField)!!
    BuilderFields.customClientBuilder = CustomClientBuilder { it.addInterceptor(existing) }
    val builderHook = installBuilderHook(BuilderFields::class.java::staticField)!!

    val builder = factory.createNewNetworkModuleClient().newBuilder()
    builderHook.apply(builder)

    assertEquals(listOf<Interceptor>(existing), builder.interceptors())
  }

  @Test
  fun `clients built with no earlier factory share one lazy HTTP cache on http-cache`() {
    val rootDir = tempFolder.newFolder("cache-root")
    var cacheDirCalls = 0
    val defaultBuilder =
      defaultClientBuilderWithSharedCache(
        cacheDir = {
          cacheDirCalls++
          rootDir
        },
      )
    val factory = installFactoryHook(FactoryFields::class.java::staticField, defaultBuilder)!!

    assertEquals(0, cacheDirCalls)

    val first = factory.createNewNetworkModuleClient()
    val second = factory.createNewNetworkModuleClient()

    try {
      assertEquals(1, cacheDirCalls)
      assertNotNull(first.cache)
      assertSame(first.cache, second.cache)
      assertEquals(File(rootDir, "http-cache"), first.cache!!.directory)
      assertEquals(10L * 1024L * 1024L, first.cache!!.maxSize())
      assertEquals(0, first.connectTimeoutMillis)
      assertEquals(0, first.readTimeoutMillis)
      assertEquals(0, first.writeTimeoutMillis)
      assertEquals(listOf<Interceptor>(forwarder), first.interceptors)
      assertEquals(listOf<Interceptor>(forwarder), second.interceptors)
    } finally {
      first.cache?.close()
    }
  }

  @Test
  fun `shared cache builder handles a null cache directory without throwing`() {
    val factory =
      installFactoryHook(
        FactoryFields::class.java::staticField,
        defaultClientBuilderWithSharedCache(cacheDir = { null }, baseBuilder = { OkHttpClient.Builder() }),
      )!!

    val client = factory.createNewNetworkModuleClient()

    assertNull(client.cache)
    assertEquals(listOf<Interceptor>(forwarder), client.interceptors)
  }

  @Test
  fun `network install initializer has no startup dependencies`() {
    assertTrue(PostHogNetworkInstallInitializer().dependencies().isEmpty())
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
