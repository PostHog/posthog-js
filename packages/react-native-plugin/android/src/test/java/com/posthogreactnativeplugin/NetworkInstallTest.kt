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
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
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
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketException
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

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
    resetDefaultFactoryCacheForTesting()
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
  fun `context-free factory client stays uncached while NetworkingModule builders share one lazy 10 MiB http-cache`() {
    val rootDir = tempFolder.newFolder("cache-root")
    var cacheDirCalls = 0
    val hits = AtomicInteger(0)
    val server = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"))
    val serverThread =
      Thread {
        while (!server.isClosed) {
          val socket =
            try {
              server.accept()
            } catch (_: SocketException) {
              break
            }
          socket.use { conn ->
            val reader = conn.getInputStream().bufferedReader()
            while (true) {
              val line = reader.readLine()
              if (line.isNullOrEmpty()) break
            }
            hits.incrementAndGet()
            val body = "hello"
            val response =
              "HTTP/1.1 200 OK\r\n" +
                "Content-Type: text/plain\r\n" +
                "Cache-Control: private, max-age=300\r\n" +
                "Content-Length: ${body.length}\r\n" +
                "Connection: close\r\n" +
                "\r\n" +
                body
            conn.getOutputStream().apply {
              write(response.toByteArray(Charsets.US_ASCII))
              flush()
            }
          }
        }
      }.apply {
        isDaemon = true
        start()
      }

    var builderCache: Cache? = null
    try {
      var defaultFactoryCache: DefaultFactoryCache? = null
      assertTrue(
        installClientFactoryHook(
          readField = FactoryFields::class.java::staticField,
          setFactory = { FactoryFields.factory = it },
          interceptor = { forwarder },
          cacheDir = {
            cacheDirCalls++
            rootDir
          },
          onDefaultFactoryInstalled = { defaultFactoryCache = it },
          log = log,
        ),
      )
      assertNotNull(defaultFactoryCache)
      assertEquals(0, cacheDirCalls)

      val factory = FactoryFields.factory!!
      val builderHook =
        wrapClientBuilder(
          earlier = null,
          interceptor = forwarder,
          defaultCache = { defaultFactoryCache!!.cacheIfActive() },
        )

      val url = "http://127.0.0.1:${server.localPort}/item"
      // Client A: context-free OkHttpClientProvider.createClient() / FrescoModule path.
      val contextFree = factory.createNewNetworkModuleClient()
      assertNull(contextFree.cache)
      assertEquals(0, cacheDirCalls)
      assertEquals(0, contextFree.connectTimeoutMillis)
      assertEquals(0, contextFree.readTimeoutMillis)
      assertEquals(0, contextFree.writeTimeoutMillis)
      assertEquals(listOf<Interceptor>(forwarder), contextFree.interceptors)

      repeat(2) {
        contextFree.newCall(Request.Builder().url(url).build()).execute().use { res ->
          assertEquals("hello", res.body?.string())
          assertNull(res.cacheResponse)
          assertNotNull(res.networkResponse)
        }
      }
      assertEquals(2, hits.get())
      assertEquals(0, cacheDirCalls)
      assertFalse(File(rootDir, "http-cache").exists())

      // Client B: NetworkingModule.sendRequestInternal() builds a fresh client from mClient.newBuilder() + builderHook.
      val client1 = contextFree.newBuilder().also(builderHook::apply).build()
      val client2 = contextFree.newBuilder().also(builderHook::apply).build()
      builderCache = client1.cache

      assertEquals(1, cacheDirCalls)
      assertNotNull(client1.cache)
      assertSame(client1.cache, client2.cache)
      assertEquals(File(rootDir, "http-cache"), client1.cache!!.directory)
      assertEquals(10L * 1024L * 1024L, client1.cache!!.maxSize())
      assertEquals(listOf<Interceptor>(forwarder), client1.interceptors)
      assertEquals(listOf<Interceptor>(forwarder), client2.interceptors)

      client1.newCall(Request.Builder().url(url).build()).execute().use { res ->
        assertEquals("hello", res.body?.string())
        assertNull(res.cacheResponse)
        assertNotNull(res.networkResponse)
      }
      assertEquals(3, hits.get())

      client2.newCall(Request.Builder().url(url).build()).execute().use { res ->
        assertEquals("hello", res.body?.string())
        assertNotNull(res.cacheResponse)
        assertNull(res.networkResponse)
      }
      assertEquals(3, hits.get())
      assertEquals(1, client1.cache!!.writeSuccessCount())
    } finally {
      builderCache?.close()
      server.close()
      serverThread.join(2_000)
    }
  }

  @Test
  fun `wrapClientBuilder applies default cache before an app CustomClientBuilder so clear and override win`() {
    val defaultDir = tempFolder.newFolder("default-http-cache")
    val appDir = tempFolder.newFolder("app-http-cache")
    val defaultCache = Cache(defaultDir, 10L * 1024L * 1024L)
    val appCache = Cache(appDir, 1024L * 1024L)

    try {
      val clearingHook =
        wrapClientBuilder(
          earlier = CustomClientBuilder { it.cache(null) },
          interceptor = forwarder,
          defaultCache = { defaultCache },
        )
      assertNull(OkHttpClient.Builder().also(clearingHook::apply).build().cache)

      val overridingHook =
        wrapClientBuilder(
          earlier = CustomClientBuilder { it.cache(appCache) },
          interceptor = forwarder,
          defaultCache = { defaultCache },
        )
      assertSame(appCache, OkHttpClient.Builder().also(overridingHook::apply).build().cache)
    } finally {
      defaultCache.close()
      appCache.close()
    }
  }

  @Test
  fun `default cache is skipped when an app factory was set before or replaces our initializer`() {
    val rootDir = tempFolder.newFolder("factory-override-cache")
    val appCache = Cache(tempFolder.newFolder("app-factory-cache"), 1024L * 1024L)

    try {
      // Earlier factory present before initializer runs: no DefaultFactoryCache recorded.
      FactoryFields.factory = OkHttpClientFactory { OkHttpClient.Builder().cache(appCache).build() }
      var installedForEarlier: DefaultFactoryCache? = null
      assertTrue(
        installClientFactoryHook(
          readField = FactoryFields::class.java::staticField,
          setFactory = { FactoryFields.factory = it },
          interceptor = { forwarder },
          cacheDir = { rootDir },
          onDefaultFactoryInstalled = { installedForEarlier = it },
          log = log,
        ),
      )
      assertNull(installedForEarlier)

      // No earlier factory when initializer runs, then app replaces OkHttpClientProvider.factory later.
      FactoryFields.factory = null
      var installedDefault: DefaultFactoryCache? = null
      assertTrue(
        installClientFactoryHook(
          readField = FactoryFields::class.java::staticField,
          setFactory = { FactoryFields.factory = it },
          interceptor = { forwarder },
          cacheDir = { rootDir },
          onDefaultFactoryInstalled = { installedDefault = it },
          log = log,
        ),
      )
      assertNotNull(installedDefault)

      val builderHook =
        wrapClientBuilder(
          earlier = null,
          interceptor = forwarder,
          defaultCache = { installedDefault!!.cacheIfActive() },
        )

      FactoryFields.factory = OkHttpClientFactory { OkHttpClient.Builder().build() }
      assertNull(FactoryFields.factory!!.createNewNetworkModuleClient().newBuilder().also(builderHook::apply).build().cache)

      FactoryFields.factory = OkHttpClientFactory { OkHttpClient.Builder().cache(appCache).build() }
      assertSame(appCache, FactoryFields.factory!!.createNewNetworkModuleClient().newBuilder().also(builderHook::apply).build().cache)
    } finally {
      appCache.close()
    }
  }

  @Test
  fun `default cache handles a null cache directory without throwing`() {
    var installedDefault: DefaultFactoryCache? = null
    assertTrue(
      installClientFactoryHook(
        readField = FactoryFields::class.java::staticField,
        setFactory = { FactoryFields.factory = it },
        interceptor = { forwarder },
        cacheDir = { null },
        onDefaultFactoryInstalled = { installedDefault = it },
        log = log,
      ),
    )

    val builderHook =
      wrapClientBuilder(
        earlier = null,
        interceptor = forwarder,
        defaultCache = { installedDefault!!.cacheIfActive() },
      )
    val client = FactoryFields.factory!!.createNewNetworkModuleClient().newBuilder().also(builderHook::apply).build()

    assertNull(client.cache)
    assertEquals(listOf<Interceptor>(forwarder), client.interceptors)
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
  fun `installClientBuilderHookOnce re-wraps when customClientBuilder is overwritten after package registration`() {
    val rootDir = tempFolder.newFolder("rewrap-cache-root")
    val builderField = NetworkingModule::class.java.staticField("customClientBuilder")
    val factoryField = OkHttpClientProvider::class.java.staticField("factory")
    val previousBuilder = builderField.get(null)
    val previousFactory = factoryField.get(null)
    var builtCache: Cache? = null
    try {
      builderField.set(null, null)
      factoryField.set(null, null)
      resetClientBuilderHookForTesting()
      resetDefaultFactoryCacheForTesting()

      assertTrue(
        installClientFactoryHook(
          readField = OkHttpClientProvider::class.java::staticField,
          setFactory = { OkHttpClientProvider.setOkHttpClientFactory(it) },
          cacheDir = { rootDir },
          log = log,
        ),
      )
      assertNotNull(defaultHttpCache())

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

      // Simulates initialize() running after an app or later package overwrote customClientBuilder.
      installClientBuilderHookOnce()
      val wrapperB = builderField.get(null) as? CustomClientBuilder
      assertNotNull(wrapperB)
      assertNotSame(wrapperA, wrapperB)
      assertNotSame(laterBuilder, wrapperB)

      val client = OkHttpClient.Builder().also(wrapperB!!::apply).build()
      builtCache = client.cache
      assertTrue(laterBuilderRan)
      assertNotNull(client.cache)
      assertSame(defaultHttpCache(), client.cache)
      assertEquals(File(rootDir, "http-cache"), client.cache!!.directory)
      assertEquals(listOf(marker, PosthogReactNativePlugin.networkInterceptor()), client.interceptors)

      // Calling again without an overwrite keeps the exact same wrapper reference.
      installClientBuilderHookOnce()
      assertSame(wrapperB, builderField.get(null))
    } finally {
      builtCache?.close()
      builderField.set(null, previousBuilder)
      factoryField.set(null, previousFactory)
      resetClientBuilderHookForTesting()
      resetDefaultFactoryCacheForTesting()
    }
  }

  @Test
  fun `wrapClientBuilder preserves an existing cache already set on the builder`() {
    val existingCache = Cache(tempFolder.newFolder("existing-http-cache"), 1024L * 1024L)
    val defaultCache = Cache(tempFolder.newFolder("unused-default-http-cache"), 10L * 1024L * 1024L)
    var defaultCacheCalls = 0
    try {
      val hook =
        wrapClientBuilder(
          earlier = null,
          interceptor = forwarder,
          defaultCache = {
            defaultCacheCalls++
            defaultCache
          },
        )
      val builder = OkHttpClient.Builder().cache(existingCache).build().newBuilder()

      assertFalse(builder.hasNoCache())
      hook.apply(builder)

      assertSame(existingCache, builder.build().cache)
      assertEquals(0, defaultCacheCalls)
    } finally {
      existingCache.close()
      defaultCache.close()
    }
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
