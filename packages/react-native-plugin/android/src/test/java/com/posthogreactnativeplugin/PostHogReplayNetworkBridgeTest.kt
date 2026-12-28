package com.posthogreactnativeplugin

import android.content.ContextWrapper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.JavaScriptModule
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.PostHogIntegration
import com.posthog.PostHogInterface
import com.posthog.internal.PostHogDateProvider
import com.posthog.internal.PostHogDeviceDateProvider
import com.posthog.internal.PostHogMemoryPreferences
import com.posthog.internal.PostHogSessionManager
import com.posthog.internal.replay.PostHogReplayNetworkMirrorState
import com.posthog.internal.replay.PostHogSessionReplayHandler
import com.posthog.internal.replay.PostHogWrapperNetworkStartState
import com.posthog.internal.replay.RREvent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.HashMap
import java.util.UUID

class PostHogReplayNetworkBridgeTest {
  private class RecordingReactContext : BridgeReactContext(ContextWrapper(null)) {
    val emittedEvents = mutableListOf<Pair<String, Any?>>()
    private val emitter =
      DeviceEventManagerModule.RCTDeviceEventEmitter { eventName, data ->
        emittedEvents += eventName to data
      }

    override fun hasActiveReactInstance(): Boolean = true

    @Suppress("UNCHECKED_CAST")
    override fun <T : JavaScriptModule> getJSModule(jsInterface: Class<T>): T {
      if (jsInterface == DeviceEventManagerModule.RCTDeviceEventEmitter::class.java) {
        return emitter as T
      }
      return super.getJSModule(jsInterface)
    }
  }

  @After
  fun tearDown() {
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePlugin.jsProject = null
    PosthogReactNativePluginModule.makeWritableMap = Arguments::makeNativeMap
    PosthogReactNativePluginModule.clearReplayNetworkStateListener()
    PostHog.close()
    PostHogSessionManager.isReactNative = false
  }

  private fun sampleRequestMap(): JavaOnlyMap =
    JavaOnlyMap.of(
      "name",
      "https://api.example.com/items",
      "method",
      "POST",
      "responseStatus",
      200.0,
      "timestamp",
      1760000000000.0,
      "duration",
      50.0,
      "transferSize",
      128.0,
      "initiatorType",
      "fetch",
      "entryType",
      "resource",
      "requestHeaders",
      JavaOnlyMap.of("content-type", "application/json", "ignored-non-string", 123.0),
      "responseHeaders",
      JavaOnlyMap.of("x-trace", "abc"),
      "requestBody",
      "{\"a\":1}",
      "responseBody",
      "{\"ok\":true}",
    )

  @Test
  fun `replayNetworkMirrorStateToMap maps native mirror state to JS wire keys`() {
    val activeState =
      PostHogReplayNetworkMirrorState(
        replayActive = true,
        explicitlyStopped = false,
        replayActivationGeneration = 4L,
        stopGeneration = 2L,
        networkLifecycleGeneration = 7L,
        captureNetworkTimingRemotely = true,
        captureNetworkHeadersRemotely = false,
        captureNetworkBodyRemotely = true,
        optedOut = false,
      )

    assertEquals(
      mapOf<String, Any>(
        "replayActive" to true,
        "explicitlyStopped" to false,
        "replayActivationGeneration" to 4L,
        "stopGeneration" to 2L,
        "lifecycleGeneration" to 7L,
        "remoteNetworkTimingEnabled" to true,
        "remoteRecordHeaders" to false,
        "remoteRecordBody" to true,
        "optedOut" to false,
      ),
      replayNetworkMirrorStateToMap(activeState),
    )

    val optedOutState =
      PostHogReplayNetworkMirrorState(
        replayActive = false,
        explicitlyStopped = false,
        replayActivationGeneration = 4L,
        stopGeneration = 2L,
        networkLifecycleGeneration = 8L,
        captureNetworkTimingRemotely = true,
        captureNetworkHeadersRemotely = false,
        captureNetworkBodyRemotely = true,
        optedOut = true,
      )

    assertEquals(
      mapOf<String, Any>(
        "replayActive" to false,
        "explicitlyStopped" to false,
        "replayActivationGeneration" to 4L,
        "stopGeneration" to 2L,
        "lifecycleGeneration" to 8L,
        "remoteNetworkTimingEnabled" to true,
        "remoteRecordHeaders" to false,
        "remoteRecordBody" to true,
        "optedOut" to true,
      ),
      replayNetworkMirrorStateToMap(optedOutState),
    )
  }

  @Test
  fun `parseWrapperNetworkStartState maps wire values and defaults unknown`() {
    assertEquals(PostHogWrapperNetworkStartState.ACTIVE, parseWrapperNetworkStartState("active"))
    assertEquals(PostHogWrapperNetworkStartState.KNOWN_INACTIVE, parseWrapperNetworkStartState("known-inactive"))
    assertEquals(PostHogWrapperNetworkStartState.UNKNOWN, parseWrapperNetworkStartState("unknown"))
    assertEquals(PostHogWrapperNetworkStartState.UNKNOWN, parseWrapperNetworkStartState(""))
    assertEquals(PostHogWrapperNetworkStartState.UNKNOWN, parseWrapperNetworkStartState(null))
    assertEquals(PostHogWrapperNetworkStartState.UNKNOWN, parseWrapperNetworkStartState("unexpected"))
  }

  @Test
  fun `captureWrapperNetworkEvent delegates cleaned item and metadata when sessionId matches`() {
    val sessionId = UUID.randomUUID().toString()
    var capturedItem: Map<String, Any>? = null
    var capturedTimestamp: Long? = null
    var capturedStartState: PostHogWrapperNetworkStartState? = null
    var capturedActivationGen: Long? = null
    var capturedStopGen: Long? = null
    var capturedLifecycleGen: Long? = null

    val meta =
      JavaOnlyMap.of(
        "startMirrorState",
        "active",
        "startReplayActivationGeneration",
        3.0,
        "startStopGeneration",
        1.0,
        "startLifecycleGeneration",
        5.0,
        "sessionId",
        sessionId.uppercase(),
      )

    val result =
      captureWrapperNetworkEvent(
        request = sampleRequestMap(),
        timestampMs = 1760000000100.0,
        stateMeta = meta,
        clockOffsetMs = 250L,
        getActiveSessionId = { sessionId },
        captureRecord = { item, ts, startState, actGen, stopGen, lifeGen ->
          capturedItem = item
          capturedTimestamp = ts
          capturedStartState = startState
          capturedActivationGen = actGen
          capturedStopGen = stopGen
          capturedLifecycleGen = lifeGen
          true
        },
      )

    assertTrue(result)
    assertEquals(1760000000350L, capturedTimestamp)
    assertEquals(PostHogWrapperNetworkStartState.ACTIVE, capturedStartState)
    assertEquals(3L, capturedActivationGen)
    assertEquals(1L, capturedStopGen)
    assertEquals(5L, capturedLifecycleGen)
    assertEquals(1760000000250L, capturedItem!!["timestamp"])
    assertEquals(50L, capturedItem!!["duration"])
    assertEquals(200L, capturedItem!!["responseStatus"])
    assertEquals(128L, capturedItem!!["transferSize"])
    assertEquals(mapOf("content-type" to "application/json"), capturedItem!!["requestHeaders"])
    assertEquals(mapOf("x-trace" to "abc"), capturedItem!!["responseHeaders"])
  }

  @Test
  fun `captureWrapperNetworkEvent rejects mismatched or absent active session without calling native capture`() {
    var captureCalls = 0
    val capture: (Map<String, Any>, Long, PostHogWrapperNetworkStartState, Long?, Long?, Long?) -> Boolean =
      { _, _, _, _, _, _ ->
        captureCalls += 1
        true
      }

    assertFalse(
      captureWrapperNetworkEvent(
        request = sampleRequestMap(),
        timestampMs = 1760000000000.0,
        stateMeta = JavaOnlyMap.of("sessionId", "session-old", "startMirrorState", "active"),
        clockOffsetMs = 0L,
        jsOwnsSessionId = true,
        getActiveSessionId = { "session-new" },
        captureRecord = capture,
      ),
    )

    assertFalse(
      captureWrapperNetworkEvent(
        request = sampleRequestMap(),
        timestampMs = 1760000000000.0,
        stateMeta = JavaOnlyMap.of("sessionId", "session-1", "startMirrorState", "active"),
        clockOffsetMs = 0L,
        getActiveSessionId = { null },
        captureRecord = capture,
      ),
    )

    assertFalse(
      captureWrapperNetworkEvent(
        request = sampleRequestMap(),
        timestampMs = Double.NaN,
        stateMeta = JavaOnlyMap.of("sessionId", "session-1", "startMirrorState", "active"),
        clockOffsetMs = 0L,
        getActiveSessionId = { "session-1" },
        captureRecord = capture,
      ),
    )

    assertEquals(0, captureCalls)
  }

  @Test
  fun `captureWrapperNetworkEvent accepts omitted sessionId when active session exists and drops non-finite generations`() {
    var capturedActivationGen: Long? = -1L
    var capturedStopGen: Long? = -1L
    var capturedLifecycleGen: Long? = -1L
    var capturedStartState: PostHogWrapperNetworkStartState? = null

    val result =
      captureWrapperNetworkEvent(
        request = sampleRequestMap(),
        timestampMs = 1760000000000.0,
        stateMeta =
          JavaOnlyMap.of(
            "startMirrorState",
            "known-inactive",
            "startReplayActivationGeneration",
            Double.NaN,
            "startStopGeneration",
            Double.POSITIVE_INFINITY,
            "startLifecycleGeneration",
            2.0,
          ),
        clockOffsetMs = 0L,
        getActiveSessionId = { "session-1" },
        captureRecord = { _, _, startState, actGen, stopGen, lifeGen ->
          capturedStartState = startState
          capturedActivationGen = actGen
          capturedStopGen = stopGen
          capturedLifecycleGen = lifeGen
          true
        },
      )

    assertTrue(result)
    assertEquals(PostHogWrapperNetworkStartState.KNOWN_INACTIVE, capturedStartState)
    assertNull(capturedActivationGen)
    assertNull(capturedStopGen)
    assertEquals(2L, capturedLifecycleGen)
  }

  @Test
  fun `buildCleanNetworkItem shifts timestamps onto sdk clock and drops null values`() {
    val map =
      JavaOnlyMap.of(
        "name",
        "https://api.example.com/items",
        "method",
        "GET",
        "timestamp",
        1760000000000.0,
        "duration",
        42.0,
        "responseStatus",
        200.0,
        "requestBody",
        null,
      )
    val cleaned = buildCleanNetworkItem(map, clockOffsetMs = 500L)
    assertEquals(1760000000500L, cleaned["timestamp"])
    assertEquals(42L, cleaned["duration"])
    assertEquals(200L, cleaned["responseStatus"])
    assertFalse(cleaned.containsKey("requestBody"))
  }

  @Test
  fun `listener registration and teardown respect module ownership across reload`() {
    val module1 = PosthogReactNativePluginModule(BridgeReactContext(ContextWrapper(null)))
    val module2 = PosthogReactNativePluginModule(BridgeReactContext(ContextWrapper(null)))
    val installedListeners = mutableListOf<((PostHogReplayNetworkMirrorState) -> Unit)?>()

    PosthogReactNativePluginModule.installReplayNetworkStateListener(module1) { installedListeners += it }
    assertSame(module1, PosthogReactNativePluginModule.replayNetworkStateModule)
    assertEquals(1, installedListeners.size)
    assertNotNull(installedListeners.last())

    // Simulate JS reload installing module2 before module1 invalidates.
    PosthogReactNativePluginModule.installReplayNetworkStateListener(module2) { installedListeners += it }
    assertSame(module2, PosthogReactNativePluginModule.replayNetworkStateModule)

    // module1 clearing its own registration must not disturb module2.
    PosthogReactNativePluginModule.clearReplayNetworkStateListener(module1) { installedListeners += it }
    assertSame(module2, PosthogReactNativePluginModule.replayNetworkStateModule)
    assertEquals(2, installedListeners.size)

    // module2 clearing its own registration clears both the active module and native listener.
    PosthogReactNativePluginModule.clearReplayNetworkStateListener(module2) { installedListeners += it }
    assertNull(PosthogReactNativePluginModule.replayNetworkStateModule)
    assertEquals(3, installedListeners.size)
    assertNull(installedListeners.last())
  }

  @Test
  fun `invalidate detaches the native mirror listener and guards unbridged bridge calls`() {
    val context = BridgeReactContext(ContextWrapper(null))
    val module = PosthogReactNativePluginModule(context)
    val sessionId = UUID.randomUUID()

    PostHog.setup(
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
    PostHogSessionManager.setSessionId(sessionId)

    PosthogReactNativePluginModule.installReplayNetworkStateListener(module)
    assertSame(module, PosthogReactNativePluginModule.replayNetworkStateModule)

    module.invalidate()
    assertNull(PosthogReactNativePluginModule.replayNetworkStateModule)

    // Verify bridgesIdentity = false guards both bridge methods.
    PosthogReactNativePlugin.bridgesIdentity = false
    val statePromise = FakePromise()
    module.getSessionReplayNetworkState(statePromise)
    assertTrue(statePromise.resolved)
    assertNull(statePromise.value)

    val capturePromise = FakePromise()
    module.captureNetworkEvent(sampleRequestMap(), 1760000000000.0, JavaOnlyMap.of("sessionId", sessionId.toString()), capturePromise)
    assertTrue(capturePromise.resolved)
    assertEquals(false, capturePromise.value)
  }

  @Test
  fun `native PostHog mirror listener fires on optOut and stops firing after clearReplayNetworkStateListener`() {
    PostHog.setup(
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )

    val initialState = PostHog.getReplayNetworkMirrorState()
    val wire = replayNetworkMirrorStateToMap(initialState)
    assertEquals(false, wire["replayActive"])
    assertEquals(false, wire["explicitlyStopped"])
    assertEquals(false, wire["optedOut"])

    val observed = mutableListOf<PostHogReplayNetworkMirrorState>()
    PostHog.setReplayNetworkMirrorStateListener { observed += it }
    assertTrue(observed.isNotEmpty())
    assertEquals(false, replayNetworkMirrorStateToMap(observed.last())["optedOut"])
    val countAfterInstall = observed.size

    PostHog.optOut()
    assertTrue(observed.size > countAfterInstall)
    assertEquals(true, replayNetworkMirrorStateToMap(observed.last())["optedOut"])
    val countAfterOptOut = observed.size

    PosthogReactNativePluginModule.clearReplayNetworkStateListener()
    PostHog.optIn()
    assertEquals(countAfterOptOut, observed.size)
  }

  private fun toJavaOnlyMap(map: Map<String, Any>): JavaOnlyMap =
    JavaOnlyMap().apply {
      for ((key, value) in map) {
        when (value) {
          is Boolean -> putBoolean(key, value)
          is Int -> putInt(key, value)
          is Long -> putDouble(key, value.toDouble())
          is Double -> putDouble(key, value)
          is String -> putString(key, value)
          else -> error("Unsupported map value for $key: $value")
        }
      }
    }

  @Test
  fun `pre-setup addListener getSessionReplayNetworkState and captureNetworkEvent do not leak state before ownership is verified`() {
    PosthogReactNativePluginModule.makeWritableMap = ::toJavaOnlyMap
    val context = RecordingReactContext()
    val module = PosthogReactNativePluginModule(context)
    val otherContext = RecordingReactContext()
    val otherModule = PosthogReactNativePluginModule(otherContext)
    val sessionId = UUID.randomUUID()

    // Native SDK is already running for Project A while bridgesIdentity still defaults to true
    // and setupNativeSdkOnUiThread has not yet verified ownership for this JS module.
    PostHog.setup(
      PostHogConfig("phc_project_a", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
    PostHogSessionManager.setSessionId(sessionId)
    assertTrue(PosthogReactNativePlugin.bridgesIdentity)
    assertNull(PosthogReactNativePluginModule.replayNetworkStateModule)

    // Pre-setup addListener must not install the native listener or emit Project A's state.
    module.addListener("PostHogSessionReplayNetworkStateChanged")
    assertNull(PosthogReactNativePluginModule.replayNetworkStateModule)
    assertTrue(context.emittedEvents.isEmpty())

    // Native state changes before setup must still not reach JS.
    PostHog.optOut()
    PostHog.optIn()
    assertTrue(context.emittedEvents.isEmpty())

    // Pre-setup getSessionReplayNetworkState must resolve null without installing the listener.
    val preSetupStatePromise = FakePromise()
    module.getSessionReplayNetworkState(preSetupStatePromise)
    assertTrue(preSetupStatePromise.resolved)
    assertNull(preSetupStatePromise.value)
    assertNull(PosthogReactNativePluginModule.replayNetworkStateModule)
    assertTrue(context.emittedEvents.isEmpty())

    // Pre-setup captureNetworkEvent must resolve false without capturing into Project A.
    val preSetupCapturePromise = FakePromise()
    module.captureNetworkEvent(
      sampleRequestMap(),
      1760000000000.0,
      JavaOnlyMap.of("sessionId", sessionId.toString(), "startMirrorState", "active"),
      preSetupCapturePromise,
    )
    assertTrue(preSetupCapturePromise.resolved)
    assertEquals(false, preSetupCapturePromise.value)

    // Once setup() verifies project ownership and installs the listener, state is pushed.
    PosthogReactNativePlugin.jsProject = "phc_project_a" to "http://localhost:1"
    PosthogReactNativePluginModule.installReplayNetworkStateListener(module)
    assertSame(module, PosthogReactNativePluginModule.replayNetworkStateModule)
    assertEquals(1, context.emittedEvents.size)
    assertEquals("PostHogSessionReplayNetworkStateChanged", context.emittedEvents.last().first)

    // A later addListener from the verified owner re-pushes current state to JS.
    module.addListener("PostHogSessionReplayNetworkStateChanged")
    assertEquals(2, context.emittedEvents.size)
    val pushedState = context.emittedEvents.last().second as ReadableMap
    assertEquals(false, pushedState.getBoolean("replayActive"))
    assertEquals(false, pushedState.getBoolean("explicitlyStopped"))
    assertEquals(false, pushedState.getBoolean("optedOut"))

    // getSessionReplayNetworkState now returns the mapped state for the verified owner.
    val verifiedStatePromise = FakePromise()
    module.getSessionReplayNetworkState(verifiedStatePromise)
    assertTrue(verifiedStatePromise.resolved)
    val resolvedState = verifiedStatePromise.value as? ReadableMap
    assertNotNull(resolvedState)
    assertEquals(false, resolvedState!!.getBoolean("replayActive"))
    assertEquals(false, resolvedState.getBoolean("explicitlyStopped"))
    assertEquals(false, resolvedState.getBoolean("optedOut"))

    // Another unverified module must not steal ownership, emit, read state, or capture.
    otherModule.addListener("PostHogSessionReplayNetworkStateChanged")
    assertSame(module, PosthogReactNativePluginModule.replayNetworkStateModule)
    assertTrue(otherContext.emittedEvents.isEmpty())

    val otherStatePromise = FakePromise()
    otherModule.getSessionReplayNetworkState(otherStatePromise)
    assertTrue(otherStatePromise.resolved)
    assertNull(otherStatePromise.value)

    val otherCapturePromise = FakePromise()
    otherModule.captureNetworkEvent(
      sampleRequestMap(),
      1760000000000.0,
      JavaOnlyMap.of("sessionId", sessionId.toString(), "startMirrorState", "active"),
      otherCapturePromise,
    )
    assertTrue(otherCapturePromise.resolved)
    assertEquals(false, otherCapturePromise.value)
  }

  @Test
  fun `project mismatch after early addListener never leaks native replay state`() {
    PosthogReactNativePluginModule.makeWritableMap = ::toJavaOnlyMap
    val context = RecordingReactContext()
    val module = PosthogReactNativePluginModule(context)
    val sessionId = UUID.randomUUID()

    PostHog.setup(
      PostHogConfig("phc_project_a", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
    PostHogSessionManager.setSessionId(sessionId)

    // JS attaches listener and polls before setupNativeSdkOnUiThread runs on the UI thread.
    module.addListener("PostHogSessionReplayNetworkStateChanged")
    val earlyStatePromise = FakePromise()
    module.getSessionReplayNetworkState(earlyStatePromise)
    assertTrue(earlyStatePromise.resolved)
    assertNull(earlyStatePromise.value)
    assertTrue(context.emittedEvents.isEmpty())

    // setupNativeSdkOnUiThread runs for Project B and detects project mismatch.
    module.setupNativeSdkOnUiThread(
      sessionId = sessionId.toString(),
      sdkOptions = JavaOnlyMap.of("projectToken", "phc_project_b", "host", "http://localhost:1"),
      sessionReplayEnabled = true,
      sdkReplayConfig = null,
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      androidNdkCrashes = false,
      fatalExceptionMarker = false,
      exceptionStepsConfig = null,
      pushConfig = null,
      promise = FakePromise(),
    )

    assertFalse(PosthogReactNativePlugin.bridgesIdentity)
    assertNull(PosthogReactNativePluginModule.replayNetworkStateModule)
    assertTrue(context.emittedEvents.isEmpty())

    // Subsequent bridge calls stay blocked.
    module.addListener("PostHogSessionReplayNetworkStateChanged")
    assertTrue(context.emittedEvents.isEmpty())

    val afterMismatchState = FakePromise()
    module.getSessionReplayNetworkState(afterMismatchState)
    assertTrue(afterMismatchState.resolved)
    assertNull(afterMismatchState.value)

    val afterMismatchCapture = FakePromise()
    module.captureNetworkEvent(
      sampleRequestMap(),
      1760000000000.0,
      JavaOnlyMap.of("sessionId", sessionId.toString(), "startMirrorState", "active"),
      afterMismatchCapture,
    )
    assertTrue(afterMismatchCapture.resolved)
    assertEquals(false, afterMismatchCapture.value)
  }

  // Records whether the bridge read the record, which it does only for an instance it may capture into.
  private class ReadTrackingMap(
    private val source: JavaOnlyMap,
  ) : ReadableMap by source {
    var read = false

    override fun toHashMap(): HashMap<String, Any?> {
      read = true
      return source.toHashMap()
    }
  }

  private fun setUpNative(projectToken: String) {
    PostHog.setup(
      PostHogConfig(projectToken, "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
  }

  private fun setUpFromJs(
    module: PosthogReactNativePluginModule,
    sessionId: UUID,
    projectToken: String,
  ) = module.setupNativeSdkOnUiThread(
    sessionId = sessionId.toString(),
    sdkOptions = JavaOnlyMap.of("projectToken", projectToken, "host", "http://localhost:1"),
    sessionReplayEnabled = false,
    sdkReplayConfig = null,
    decideReplayConfig = null,
    nativeErrorTrackingAutocapture = false,
    androidNdkCrashes = false,
    fatalExceptionMarker = false,
    exceptionStepsConfig = null,
    pushConfig = null,
    promise = FakePromise(),
  )

  private fun readsRecord(
    module: PosthogReactNativePluginModule,
    sessionId: UUID,
  ): Boolean {
    val request = ReadTrackingMap(sampleRequestMap())
    module.captureNetworkEvent(request, 1760000000000.0, JavaOnlyMap.of("sessionId", sessionId.toString()), FakePromise())
    return request.read
  }

  private fun nativeState(module: PosthogReactNativePluginModule): Any? =
    FakePromise().also { module.getSessionReplayNetworkState(it) }.value

  @Test
  fun `an instance of another project set up after close() shares no state and takes no records`() {
    PosthogReactNativePluginModule.makeWritableMap = ::toJavaOnlyMap
    val context = RecordingReactContext()
    val module = PosthogReactNativePluginModule(context)
    val sessionId = UUID.randomUUID()
    setUpNative("phc_project_a")
    setUpFromJs(module, sessionId, "phc_project_a")
    assertNotNull(nativeState(module))
    assertTrue(readsRecord(module, sessionId))

    context.emittedEvents.clear()
    PostHog.close()

    val closed = context.emittedEvents.last().second as ReadableMap
    assertFalse(closed.getBoolean("replayActive"))
    assertTrue(closed.getBoolean("optedOut"))

    context.emittedEvents.clear()
    setUpNative("phc_project_b")
    PostHogSessionManager.setSessionId(sessionId)
    module.addListener("PostHogSessionReplayNetworkStateChanged")
    PostHog.optOut()
    PostHog.optIn()

    assertTrue(context.emittedEvents.isNotEmpty())
    for ((_, data) in context.emittedEvents) {
      val state = data as ReadableMap
      assertFalse(state.getBoolean("replayActive"))
      assertTrue(state.getBoolean("optedOut"))
    }
    assertNull(nativeState(module))
    assertFalse(readsRecord(module, sessionId))
  }

  @Test
  fun `an instance of the same project set up after close() keeps sharing state and taking records`() {
    PosthogReactNativePluginModule.makeWritableMap = ::toJavaOnlyMap
    val context = RecordingReactContext()
    val module = PosthogReactNativePluginModule(context)
    val sessionId = UUID.randomUUID()
    setUpNative("phc_project_a")
    setUpFromJs(module, sessionId, "phc_project_a")
    PostHog.close()

    context.emittedEvents.clear()
    setUpNative("phc_project_a")
    PostHogSessionManager.setSessionId(sessionId)

    assertFalse((context.emittedEvents.last().second as ReadableMap).getBoolean("optedOut"))
    assertNotNull(nativeState(module))
    assertTrue(readsRecord(module, sessionId))
  }

  private class ActiveReplay : PostHogIntegration, PostHogSessionReplayHandler {
    val recordSessionIds = mutableListOf<String?>()
    val records = mutableListOf<RREvent>()

    override fun install(postHog: PostHogInterface) {}

    override fun start(resumeCurrent: Boolean) {}

    override fun stop() {}

    override fun isActive(): Boolean = true

    override fun debugProperties(): Map<String, Any> = emptyMap()

    override fun onEvent(
      event: String,
      properties: Map<String, Any>?,
    ) {}

    override fun onSessionIdChanged() {}

    override fun captureReplayEvents(
      events: List<RREvent>,
      sessionId: String?,
    ): Boolean {
      records += events
      return recordSessionIds.add(sessionId)
    }
  }

  /** Runs [block] with a recording app-owned instance that a JS client with [sessionId] has adopted. */
  private fun withRecordingAppInstance(
    sessionId: UUID,
    block: (PosthogReactNativePluginModule, ActiveReplay) -> Unit,
  ) {
    val replay = ActiveReplay()
    PosthogReactNativePluginModule.makeWritableMap = ::toJavaOnlyMap
    val module = PosthogReactNativePluginModule(RecordingReactContext())
    PostHog.setup(
      PostHogConfig("phc_project_a", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences().apply { setValue("capturePerformance", true) }
        addIntegration(replay)
      },
    )
    setUpFromJs(module, sessionId, "phc_project_a")
    block(module, replay)
  }

  private fun recordMeta(sessionId: UUID): JavaOnlyMap {
    val state = PostHog.getReplayNetworkMirrorState()
    return JavaOnlyMap.of(
      "sessionId",
      sessionId.toString(),
      "startMirrorState",
      "active",
      "startReplayActivationGeneration",
      state.replayActivationGeneration.toDouble(),
      "startStopGeneration",
      state.stopGeneration.toDouble(),
      "startLifecycleGeneration",
      state.networkLifecycleGeneration.toDouble(),
    )
  }

  private fun capture(
    module: PosthogReactNativePluginModule,
    meta: JavaOnlyMap,
  ): Any? = FakePromise().also { module.captureNetworkEvent(sampleRequestMap(), 1760000000000.0, meta, it) }.value

  @Test
  fun `a record moves from the device clock onto the native SDK's clock`() {
    val sessionId = UUID.randomUUID()
    withRecordingAppInstance(sessionId) { module, replay ->
      PostHog.getConfig<PostHogConfig>()!!.dateProvider =
        object : PostHogDateProvider by PostHogDeviceDateProvider() {
          override fun currentTimeMillis(): Long = System.currentTimeMillis() + 60_000L
        }

      assertEquals(true, capture(module, recordMeta(sessionId)))

      val event = replay.records.single()
      val payload = (event.data as Map<*, *>)["payload"] as Map<*, *>
      val request = (payload["requests"] as List<*>).single() as Map<*, *>
      // Both clocks are read one after the other, so the offset can be a little under 60 s.
      val expected = 1760000059000L..1760000060000L
      assertTrue("event at ${event.timestamp}", event.timestamp in expected)
      assertTrue("request at ${request["timestamp"]}", request["timestamp"] as Long in expected)
    }
  }

  @Test
  fun `a record reaches the session native started itself on an app-owned instance`() {
    val jsSessionId = UUID.randomUUID()
    withRecordingAppInstance(jsSessionId) { module, replay ->
      assertEquals(true, capture(module, recordMeta(jsSessionId)))

      PostHogSessionManager.endSession()
      PostHogSessionManager.startSession()
      val rotatedSessionId = PostHogSessionManager.getActiveSessionId()
      assertEquals(true, capture(module, recordMeta(jsSessionId)))

      PostHog.reset()
      val resetSessionId = PostHogSessionManager.getActiveSessionId()
      assertEquals(true, capture(module, recordMeta(jsSessionId)))

      assertEquals(3, setOf(jsSessionId, rotatedSessionId, resetSessionId).size)
      assertEquals(listOf(jsSessionId, rotatedSessionId, resetSessionId).map { it.toString() }, replay.recordSessionIds)
    }
  }

  @Test
  fun `an app-owned instance takes no record from before a reset, stop or opt-out, or without a session`() {
    val jsSessionId = UUID.randomUUID()
    withRecordingAppInstance(jsSessionId) { module, replay ->
      val beforeReset = recordMeta(jsSessionId)
      PostHog.reset()
      assertEquals(false, capture(module, beforeReset))

      val beforeEnd = recordMeta(jsSessionId)
      PostHogSessionManager.endSession()
      assertEquals(false, capture(module, beforeEnd))
      PostHogSessionManager.startSession()

      val beforeOptOut = recordMeta(jsSessionId)
      PostHog.optOut()
      assertEquals(false, capture(module, beforeOptOut))
      PostHog.optIn()
      assertEquals(false, capture(module, beforeOptOut))

      val beforeStop = recordMeta(jsSessionId)
      PostHog.stopSessionReplay()
      assertEquals(false, capture(module, beforeStop))

      assertTrue(replay.recordSessionIds.isEmpty())
    }
  }

  @Test
  fun `a record of another session is dropped while JS owns the session id`() {
    val jsSessionId = UUID.randomUUID()
    withRecordingAppInstance(jsSessionId) { module, replay ->
      // What PostHogAndroid.setup() sets for a config the plugin builds.
      PostHogSessionManager.isReactNative = true

      assertEquals(false, capture(module, recordMeta(UUID.randomUUID())))
      assertEquals(true, capture(module, recordMeta(jsSessionId)))
      assertEquals(listOf(jsSessionId.toString()), replay.recordSessionIds)
    }
  }
}
