package com.posthogreactnativeplugin

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.PostHogEventName
import com.posthog.PostHogInterface
import com.posthog.PostHogOkHttpInterceptor
import com.posthog.internal.PostHogApi
import com.posthog.internal.PostHogMemoryPreferences
import com.posthog.internal.PostHogRemoteConfig
import com.posthog.internal.replay.RRPluginEvent
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.Closeable
import java.io.IOException
import java.lang.reflect.Proxy
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

class PostHogNetworkForwardingInterceptorTest {
  private class CountingInterceptor(
    private val response: Response = response(),
    private val error: Throwable? = null,
  ) : Interceptor {
    var calls = 0

    override fun intercept(chain: Interceptor.Chain): Response {
      calls++
      error?.let { throw it }
      return response
    }
  }

  private class RecordedNetworkHarness : Closeable {
    val sessionId: UUID = UUID.randomUUID()
    val capturedUrls = CopyOnWriteArrayList<String>()
    private val remoteExecutor = Executors.newSingleThreadExecutor()
    val config: PostHogConfig =
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences =
          PostHogMemoryPreferences().apply {
            setValue("capturePerformance", true)
          }
      }

    init {
      config.remoteConfigHolder = PostHogRemoteConfig(config, PostHogApi(config), remoteExecutor)
    }

    val postHog: PostHogInterface =
      Proxy.newProxyInstance(
        PostHogInterface::class.java.classLoader,
        arrayOf(PostHogInterface::class.java),
      ) { proxy, method, args ->
        when (method.name) {
          "getConfig" -> config
          "isOptOut" -> false
          "isSessionReplayActive" -> true
          "getSessionId" -> sessionId
          "distinctId" -> "test-user"
          "capture" -> {
            val eventName = args?.getOrNull(0) as? String
            val properties = args?.getOrNull(2) as? Map<*, *>
            if (eventName == PostHogEventName.SNAPSHOT.event) {
              val snapshotData = properties?.get("\$snapshot_data") as? List<*>
              snapshotData.orEmpty().filterIsInstance<RRPluginEvent>().forEach { event ->
                val data = event.data as? Map<*, *>
                if (data?.get("plugin") == "rrweb/network@1") {
                  val payload = data["payload"] as? Map<*, *>
                  val requests = payload?.get("requests") as? List<*>
                  requests.orEmpty().filterIsInstance<Map<*, *>>().forEach { req ->
                    (req["name"] as? String)?.let { capturedUrls += it }
                  }
                }
              }
            }
            Unit
          }
          "equals" -> proxy === args?.firstOrNull()
          "hashCode" -> System.identityHashCode(proxy)
          "toString" -> "FakePostHog"
          else -> throw UnsupportedOperationException("Unexpected PostHogInterface call: ${method.name}")
        }
      } as PostHogInterface

    fun awaitIdle() {
      assertTrue("Timed out waiting for network capture processor", config.replayNetworkCaptureProcessor.awaitIdle())
    }

    override fun close() {
      config.replayNetworkCaptureProcessor.awaitIdle()
      config.replayNetworkCaptureProcessor.clearPending()
      remoteExecutor.shutdownNow()
    }
  }

  private val delegate = CountingInterceptor()

  /** The app's context, whose preferences outlive a launch. */
  private class AppContext : BridgeReactContext(ContextWrapper(null)) {
    val preferences = FakeSharedPreferences()
    var preferencesReads = 0

    override fun getApplicationContext(): Context = this

    override fun getSharedPreferences(
      name: String?,
      mode: Int,
    ): SharedPreferences {
      preferencesReads++
      return preferences
    }
  }

  private val appContext = AppContext()

  @Before
  fun setUp() {
    PosthogReactNativePluginModule.makeWritableMap = { map ->
      JavaOnlyMap().apply { map.forEach { (key, value) -> putBoolean(key, value as Boolean) } }
    }
  }

  @After
  fun tearDown() {
    PosthogReactNativePluginModule.makeWritableMap = Arguments::makeNativeMap
    PosthogReactNativePlugin.appContext = null
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePlugin.jsProject = null
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true
    PosthogReactNativePluginModule.clearReplayNetworkStateListener()
    PostHog.close()
  }

  private fun setUpFromAppCode() {
    PostHog.setup(
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
  }

  private fun setUpFromJs(
    captureNetworkTelemetry: Boolean?,
    projectToken: String = "phc_test",
    networkCaptureOffLocally: Boolean? = null,
  ): Any? {
    if (!isSharedInstanceSetUp()) {
      setUpFromAppCode()
    }
    val promise = FakePromise()
    PosthogReactNativePluginModule(appContext).setupNativeSdkOnUiThread(
      sessionId = UUID.randomUUID().toString(),
      sdkOptions = JavaOnlyMap.of("projectToken", projectToken, "host", "http://localhost:1"),
      sessionReplayEnabled = true,
      sdkReplayConfig =
        captureNetworkTelemetry?.let { value ->
          JavaOnlyMap.of("captureNetworkTelemetry", value).apply {
            networkCaptureOffLocally?.let { putBoolean("networkCaptureOffLocally", it) }
          }
        },
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      androidNdkCrashes = false,
      fatalExceptionMarker = false,
      exceptionStepsConfig = null,
      pushConfig = null,
      promise = promise,
    )
    return promise.value
  }

  /** What the JS of another project sends: `networkCaptureOffLocally`, or nothing for it from an older JS layer. */
  private fun setUpFromOtherProject(
    isOff: Boolean,
    isOlderJs: Boolean = false,
  ): Any? = setUpFromJs(!isOff, projectToken = "phc_other", networkCaptureOffLocally = isOff.takeUnless { isOlderJs })

  /** Whether requests are recorded now, and again before JS runs in the next launch. */
  private fun recordsNowAndNextLaunch(): Pair<Boolean, Boolean> {
    val forwarder = PosthogReactNativePlugin.networkForwarder
    val now = forwarder.captureNetworkTelemetry
    forwarder.resetForTesting()
    return now to forwarder.captureNetworkTelemetry
  }

  private fun turnOffNetworkRecording(): Any? = FakePromise().also { PosthogReactNativePluginModule(appContext).turnOffNetworkRecordingOnUiThread(it) }.value

  /** The URLs that [forwarder] hands to an app-owned instance that already records. */
  private fun recordedUrls(forwarder: (PostHogInterface) -> PostHogNetworkForwardingInterceptor = { PostHogNetworkForwardingInterceptor(postHog = it) }): List<String> =
    RecordedNetworkHarness().use { harness ->
      okHttpClient(forwarder(harness.postHog)) {}
        .newCall(Request.Builder().url(STARTUP_URL).build())
        .execute()
        .use { it.body?.string() }
      harness.awaitIdle()
      harness.capturedUrls.toList()
    }

  @Test
  fun `a request before JS setup() follows the JS setup() of the last launch`() {
    PostHogEarlySetupInitializer().create(appContext)
    assertEquals(listOf(STARTUP_URL), recordedUrls())

    setUpFromJs(captureNetworkTelemetry = false)
    assertEquals(emptyList<String>(), recordedUrls())

    // The app removed the options: this launch still starts off, and the one after its JS setup() starts on.
    setUpFromJs(captureNetworkTelemetry = null)
    assertEquals(listOf(STARTUP_URL), recordedUrls())
  }

  @Test
  fun `logs once that the stored value keeps capture off, until a JS setup() decides`() {
    PosthogReactNativePlugin.appContext = appContext
    val logged = mutableListOf<String>()
    RecordedNetworkHarness().use { harness ->
      fun send(forwarder: PostHogNetworkForwardingInterceptor) {
        okHttpClient(forwarder) {}
          .newCall(Request.Builder().url(STARTUP_URL).build())
          .execute()
          .use { it.body?.string() }
        harness.awaitIdle()
      }

      fun forwarder() = PostHogNetworkForwardingInterceptor(harness.postHog) { logged += it }

      send(forwarder())
      assertEquals(listOf(STARTUP_URL), harness.capturedUrls.toList())
      assertEquals(emptyList<String>(), logged)

      harness.capturedUrls.clear()
      writeNetworkCaptureMirror(false)
      val nativeOnlyLaunch = forwarder()
      send(nativeOnlyLaunch)
      send(nativeOnlyLaunch)
      assertEquals(emptyList<String>(), harness.capturedUrls.toList())
      assertEquals(1, logged.size)
      assertTrue(logged[0].contains("until posthog-react-native sets the plugin up"))

      logged.clear()
      for (captureNetworkTelemetry in listOf(false, true)) {
        writeNetworkCaptureMirror(false)
        send(forwarder().also { it.captureNetworkTelemetry = captureNetworkTelemetry })
      }
      assertEquals(listOf(STARTUP_URL), harness.capturedUrls.toList())
      assertEquals(emptyList<String>(), logged)
    }
  }

  @Test
  fun `a JS setup() of this launch overrides the stored value`() {
    PostHogEarlySetupInitializer().create(appContext)
    setUpFromJs(captureNetworkTelemetry = false)

    val urls =
      recordedUrls {
        PostHogNetworkForwardingInterceptor(postHog = it).apply {
          captureNetworkTelemetry = true
          writeNetworkCaptureMirror(false)
        }
      }

    assertEquals(listOf(STARTUP_URL), urls)
  }

  @Test
  fun `another project's setup() never turns capture on over an off that the running project stored`() {
    PostHogEarlySetupInitializer().create(appContext)
    setUpFromJs(captureNetworkTelemetry = false)

    setUpFromOtherProject(isOff = false)
    assertEquals(false to false, recordsNowAndNextLaunch())

    for (isOlderJs in listOf(false, true)) {
      val result = setUpFromOtherProject(isOff = false, isOlderJs = isOlderJs)
      assertEquals(JavaOnlyMap.of("projectMismatch", true, "recordsNetwork", false), result)
      assertEquals(false to false, recordsNowAndNextLaunch())
    }

    setUpFromJs(captureNetworkTelemetry = true)
    assertEquals(true to true, recordsNowAndNextLaunch())
  }

  @Test
  fun `another project's setup() turns capture on over its own off of an earlier launch`() {
    PostHogEarlySetupInitializer().create(appContext)

    for (isOlderJs in listOf(false, true)) {
      setUpFromOtherProject(isOff = true, isOlderJs = isOlderJs)
      setUpFromOtherProject(isOff = false, isOlderJs = isOlderJs)
      assertEquals(false to false, recordsNowAndNextLaunch())

      val result = setUpFromOtherProject(isOff = false, isOlderJs = isOlderJs)
      assertEquals(JavaOnlyMap.of("projectMismatch", true, "recordsNetwork", true), result)
      assertEquals(true to true, recordsNowAndNextLaunch())
    }
  }

  @Test
  fun `capture stays off until both the running and the other project's stored off are gone`() {
    PostHogEarlySetupInitializer().create(appContext)

    fun turnOffFromBoth() {
      setUpFromJs(captureNetworkTelemetry = false)
      PosthogReactNativePlugin.networkForwarder.resetForTesting()
      setUpFromOtherProject(isOff = true)
      assertEquals(false to false, recordsNowAndNextLaunch())
    }

    turnOffFromBoth()
    setUpFromOtherProject(isOff = false)
    assertEquals(false to false, recordsNowAndNextLaunch())

    // The running project's setup() already counts every live mask callback, so it decides alone.
    turnOffFromBoth()
    setUpFromJs(captureNetworkTelemetry = true)
    assertEquals(true to true, recordsNowAndNextLaunch())
  }

  @Test
  fun `turnOffNetworkRecording without a setup() of the running project doesn't keep capture off for good`() {
    PostHogEarlySetupInitializer().create(appContext)
    setUpFromAppCode()

    assertEquals(true, turnOffNetworkRecording())
    assertEquals(false to false, recordsNowAndNextLaunch())

    setUpFromOtherProject(isOff = false)
    assertEquals(true to true, recordsNowAndNextLaunch())
  }

  @Test
  fun `turnOffNetworkRecording after a setup() of the running project holds against another project`() {
    PostHogEarlySetupInitializer().create(appContext)
    setUpFromJs(captureNetworkTelemetry = true)

    assertEquals(true, turnOffNetworkRecording())
    assertEquals(false to false, recordsNowAndNextLaunch())

    setUpFromOtherProject(isOff = false)
    assertEquals(false to false, recordsNowAndNextLaunch())
  }

  @Test
  fun `turnOffNetworkRecording before app code sets PostHog up records no request`() {
    PostHogEarlySetupInitializer().create(appContext)
    PosthogReactNativePlugin.networkForwarder.resetForTesting()

    assertEquals(false, turnOffNetworkRecording())
    setUpFromAppCode()
    assertEquals(false to false, recordsNowAndNextLaunch())
    assertEquals(emptyList<String>(), recordedUrls())

    setUpFromJs(captureNetworkTelemetry = true)
    assertEquals(true to true, recordsNowAndNextLaunch())
  }

  @Test
  fun `app launch leaves the preferences for the first request to read`() {
    PostHogEarlySetupInitializer().create(appContext)
    assertEquals(0, appContext.preferencesReads)

    recordedUrls()
    assertTrue(appContext.preferencesReads > 0)
  }

  @Test
  fun `records when the stored value can't be read`() {
    PosthogReactNativePlugin.appContext =
      object : ContextWrapper(null) {
        override fun getSharedPreferences(
          name: String?,
          mode: Int,
        ): SharedPreferences = throw IllegalStateException("locked until the first unlock")
      }

    assertEquals(listOf(STARTUP_URL), recordedUrls())
  }

  @Test
  fun `capture is on before any setup`() {
    assertTrue(PostHogNetworkForwardingInterceptor(delegate).captureNetworkTelemetry)
    assertTrue(PostHogNetworkForwardingInterceptor().captureNetworkTelemetry)
  }

  @Test
  fun `returns the delegate's response and rethrows its exception unchanged`() {
    val response = response()
    assertSame(response, PostHogNetworkForwardingInterceptor(CountingInterceptor(response)).intercept(chain()))

    val error = IOException("offline")
    try {
      PostHogNetworkForwardingInterceptor(CountingInterceptor(error = error)).intercept(chain())
      fail("expected the delegate's exception")
    } catch (e: IOException) {
      assertSame(error, e)
    }
  }

  @Test
  fun `skips Expo local file requests without invoking the delegate`() {
    var delegateCalls = 0
    val clientForwarder =
      PostHogNetworkForwardingInterceptor(
        delegate =
          Interceptor { chain ->
            delegateCalls++
            chain.proceed(chain.request())
          },
      )
    val fileInterceptor =
      Interceptor { chain ->
        Response
          .Builder()
          .request(chain.request())
          .protocol(Protocol.HTTP_1_1)
          .code(200)
          .message("OK")
          .body("local-bytes".toResponseBody("text/plain".toMediaType()))
          .build()
      }
    val client =
      OkHttpClient
        .Builder()
        .addInterceptor(clientForwarder)
        .addInterceptor(fileInterceptor)
        .build()

    clientForwarder.captureNetworkTelemetry = true
    client.newCall(Request.Builder().url("http://filesystem.local/data/user/0/app/photo.jpg").build()).execute().use { res ->
      assertEquals(200, res.code)
      assertEquals("local-bytes", res.body?.string())
    }
    clientForwarder.captureNetworkTelemetry = false
    client.newCall(Request.Builder().url("http://filesystem.local/android_asset/index.html").build()).execute().use { res ->
      assertEquals(200, res.code)
      assertEquals("local-bytes", res.body?.string())
    }

    assertEquals(0, delegateCalls)

    clientForwarder.captureNetworkTelemetry = true
    client.newCall(Request.Builder().url("https://filesystem.local/path").build()).execute().use { assertEquals(200, it.code) }
    client.newCall(Request.Builder().url("http://filesystem.local:8080/path").build()).execute().use { assertEquals(200, it.code) }
    client.newCall(Request.Builder().url("http://user@filesystem.local/path").build()).execute().use { assertEquals(200, it.code) }
    client.newCall(Request.Builder().url("http://example.com/filesystem.local").build()).execute().use { assertEquals(200, it.code) }
    assertEquals(4, delegateCalls)
  }

  @Test
  fun `the production forwarder holds a PostHogOkHttpInterceptor delegate wired to live providers`() {
    val production = PostHogNetworkForwardingInterceptor()

    assertTrue(production.delegate is PostHogOkHttpInterceptor)
    val telemetryProvider = telemetryProviderOf(production.delegate)
    val offGenProvider = offGenerationProviderOf(production.delegate)
    assertNotNull(offGenProvider)

    assertTrue(telemetryProvider())
    assertEquals(0L, offGenProvider!!())

    production.captureNetworkTelemetry = false
    assertFalse(telemetryProvider())
    assertEquals(1L, offGenProvider())

    production.captureNetworkTelemetry = true
    assertTrue(telemetryProvider())
    assertEquals(1L, offGenProvider())

    production.captureNetworkTelemetry = false
    assertFalse(telemetryProvider())
    assertEquals(2L, offGenProvider())
  }

  @Test
  fun `mid-flight true to false drops the in-flight request while control request records`() {
    RecordedNetworkHarness().use { harness ->
      val liveForwarder = PostHogNetworkForwardingInterceptor(postHog = harness.postHog)
      var onDownstream: (() -> Unit)? = null
      val client = okHttpClient(liveForwarder) { onDownstream?.invoke() }

      // Control request: captureNetworkTelemetry stays true throughout.
      client.newCall(Request.Builder().url("https://api.example.com/control").build()).execute().use { res ->
        assertEquals(200, res.code)
        assertEquals("ok", res.body?.string())
      }
      harness.awaitIdle()
      assertEquals(listOf("https://api.example.com/control"), harness.capturedUrls)

      // Mid-flight true -> false: JS setup() disables native network telemetry while request is in flight.
      harness.capturedUrls.clear()
      onDownstream = { liveForwarder.captureNetworkTelemetry = false }
      client.newCall(Request.Builder().url("https://api.example.com/in-flight-off").build()).execute().use { res ->
        assertEquals(200, res.code)
        assertEquals("ok", res.body?.string())
      }
      harness.awaitIdle()
      assertTrue(harness.capturedUrls.isEmpty())
    }
  }

  @Test
  fun `mid-flight true to false to true drops the in-flight request via off-generation and records the next`() {
    RecordedNetworkHarness().use { harness ->
      val liveForwarder = PostHogNetworkForwardingInterceptor(postHog = harness.postHog)
      var onDownstream: (() -> Unit)? = null
      val client = okHttpClient(liveForwarder) { onDownstream?.invoke() }

      onDownstream = {
        liveForwarder.captureNetworkTelemetry = false
        liveForwarder.captureNetworkTelemetry = true
      }
      client.newCall(Request.Builder().url("https://api.example.com/in-flight-toggle").build()).execute().use { res ->
        assertEquals(200, res.code)
        assertEquals("ok", res.body?.string())
      }
      harness.awaitIdle()
      assertTrue(harness.capturedUrls.isEmpty())

      onDownstream = null
      client.newCall(Request.Builder().url("https://api.example.com/after-re-enable").build()).execute().use { res ->
        assertEquals(200, res.code)
        assertEquals("ok", res.body?.string())
      }
      harness.awaitIdle()
      assertEquals(listOf("https://api.example.com/after-re-enable"), harness.capturedUrls)
    }
  }

  @Test
  fun `mid-flight false to true does not record the in-flight request and records the next`() {
    RecordedNetworkHarness().use { harness ->
      val liveForwarder = PostHogNetworkForwardingInterceptor(postHog = harness.postHog)
      liveForwarder.captureNetworkTelemetry = false
      var onDownstream: (() -> Unit)? = null
      val client = okHttpClient(liveForwarder) { onDownstream?.invoke() }

      onDownstream = { liveForwarder.captureNetworkTelemetry = true }
      client.newCall(Request.Builder().url("https://api.example.com/started-off").build()).execute().use { res ->
        assertEquals(200, res.code)
        assertEquals("ok", res.body?.string())
      }
      harness.awaitIdle()
      assertTrue(harness.capturedUrls.isEmpty())

      onDownstream = null
      client.newCall(Request.Builder().url("https://api.example.com/started-on").build()).execute().use { res ->
        assertEquals(200, res.code)
        assertEquals("ok", res.body?.string())
      }
      harness.awaitIdle()
      assertEquals(listOf("https://api.example.com/started-on"), harness.capturedUrls)
    }
  }

  @Suppress("UNCHECKED_CAST")
  private fun telemetryProviderOf(interceptor: Interceptor): () -> Boolean {
    assertTrue(interceptor is PostHogOkHttpInterceptor)
    val field = PostHogOkHttpInterceptor::class.java.getDeclaredField("captureNetworkTelemetryProvider")
    field.isAccessible = true
    return field.get(interceptor) as () -> Boolean
  }

  @Suppress("UNCHECKED_CAST")
  private fun offGenerationProviderOf(interceptor: Interceptor): (() -> Long)? {
    assertTrue(interceptor is PostHogOkHttpInterceptor)
    val field = PostHogOkHttpInterceptor::class.java.getDeclaredField("captureNetworkTelemetryOffGenerationProvider")
    field.isAccessible = true
    return field.get(interceptor) as (() -> Long)?
  }

  private fun okHttpClient(
    interceptor: Interceptor,
    onDownstream: () -> Unit,
  ): OkHttpClient =
    OkHttpClient
      .Builder()
      .addInterceptor(interceptor)
      .addInterceptor { chain ->
        onDownstream()
        Response
          .Builder()
          .request(chain.request())
          .protocol(Protocol.HTTP_1_1)
          .code(200)
          .message("OK")
          .body("ok".toResponseBody("text/plain".toMediaType()))
          .build()
      }.build()

  private companion object {
    const val STARTUP_URL = "https://api.example.com/startup?token=abc"

    fun response(): Response =
      Response
        .Builder()
        .request(Request.Builder().url("http://localhost/").build())
        .protocol(Protocol.HTTP_1_1)
        .code(200)
        .message("OK")
        .build()

    fun chain(url: String = "http://localhost/"): Interceptor.Chain {
      val request = Request.Builder().url(url).build()
      return Proxy.newProxyInstance(Interceptor.Chain::class.java.classLoader, arrayOf(Interceptor.Chain::class.java)) { _, method, _ ->
        when (method.name) {
          "request" -> request
          else -> throw UnsupportedOperationException(method.name)
        }
      } as Interceptor.Chain
    }
  }
}
