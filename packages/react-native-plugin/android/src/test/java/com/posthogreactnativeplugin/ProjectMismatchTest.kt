package com.posthogreactnativeplugin

import android.content.ContextWrapper
import android.content.SharedPreferences
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.internal.PostHogMemoryPreferences
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.UUID

/** A JS reload that brings another project leaves the running instance alone, except for an opt-out. */
class ProjectMismatchTest {
  // A context with a live JS runtime that records whether the bridge reached for it.
  private class LiveContext : BridgeReactContext(ContextWrapper(null)) {
    var probed = false
    val preferences = FakeSharedPreferences()

    override fun getSharedPreferences(
      name: String?,
      mode: Int,
    ): SharedPreferences = preferences

    override fun hasActiveReactInstance(): Boolean {
      probed = true
      return true
    }
  }

  private val context = LiveContext()
  private val module = PosthogReactNativePluginModule(context)

  @Before
  fun setUp() {
    PostHog.setup(
      PostHogConfig("phc_running", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
    PosthogReactNativePlugin.bridgesIdentity = false
    PosthogReactNativePluginModule.makeWritableMap = { map ->
      JavaOnlyMap().apply { map.forEach { (key, value) -> putBoolean(key, value as Boolean) } }
    }
  }

  @After
  fun tearDown() {
    PosthogReactNativePluginModule.makeWritableMap = Arguments::makeNativeMap
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true
    PosthogReactNativePluginModule.pushModule = null
    PosthogReactNativePluginModule.pushIdentityCompletions.clear()
    PostHog.close()
  }

  @Test
  fun `rejects a fatal crash from the other project`() {
    val promise = FakePromise()

    module.captureFatalException("user", "2026-12-14T00:00:00.000Z", JavaOnlyMap(), promise)

    assertEquals("PosthogReactNativePluginFatalCaptureError", promise.rejectedCode)
  }

  @Test
  fun `passes an opt-out through but not an opt-in`() {
    module.setOptOut(true, FakePromise())
    assertTrue(PostHog.isOptOut())

    module.setOptOut(false, FakePromise())
    assertTrue(PostHog.isOptOut())
  }

  @Test
  fun `stores the other project's opt-out for early setup but not its opt-in`() {
    module.setOptOut(true, FakePromise())
    module.setOptOut(false, FakePromise())

    assertEquals(true, context.preferences.values[optOutMirrorKey("phc_running", "http://localhost:1")])
  }

  @Test
  fun `declines a push identity request instead of asking the other project's JS`() {
    PosthogReactNativePluginModule.pushModule = module
    var completed = false
    var token: String? = "unset"

    PosthogReactNativePluginModule.bridgingPushIdentityProvider("user-a", "app-a") {
      completed = true
      token = it
    }

    assertTrue(completed)
    assertNull(token)
    assertFalse(context.probed)
  }

  @Test
  fun `reaches for JS to mint a push identity token while identity is bridged`() {
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePluginModule.pushModule = module

    PosthogReactNativePluginModule.bridgingPushIdentityProvider("user-a", "app-a") {}

    assertTrue(context.probed)
  }

  @Test
  fun `hands a pending push identity request no token from the other project`() {
    var token: String? = "unset"
    PosthogReactNativePluginModule.pushIdentityCompletions["request"] = { token = it }

    module.providePushIdentityToken("request", "jwt-from-other-project", FakePromise())

    assertNull(token)
    assertFalse(PosthogReactNativePluginModule.pushIdentityCompletions.containsKey("request"))
  }

  @Test
  fun `turns network capture off on project mismatch, but never back on`() {
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true

    module.setupNativeSdkOnUiThread(
      sessionId = UUID.randomUUID().toString(),
      sdkOptions = JavaOnlyMap.of("projectToken", "phc_other", "host", "http://localhost:1"),
      sessionReplayEnabled = true,
      sdkReplayConfig = JavaOnlyMap.of("captureNetworkTelemetry", false),
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      androidNdkCrashes = false,
      fatalExceptionMarker = false,
      exceptionStepsConfig = null,
      pushConfig = null,
      promise = FakePromise(),
    )

    assertFalse(PosthogReactNativePlugin.bridgesIdentity)
    assertFalse(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)

    module.setupNativeSdkOnUiThread(
      sessionId = UUID.randomUUID().toString(),
      sdkOptions = JavaOnlyMap.of("projectToken", "phc_other", "host", "http://localhost:1"),
      sessionReplayEnabled = true,
      sdkReplayConfig = JavaOnlyMap.of("captureNetworkTelemetry", true),
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      androidNdkCrashes = false,
      fatalExceptionMarker = false,
      exceptionStepsConfig = null,
      pushConfig = null,
      promise = FakePromise(),
    )

    assertFalse(PosthogReactNativePlugin.bridgesIdentity)
    assertFalse(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
  }

  private fun setupResult(
    projectToken: String,
    captureNetworkTelemetry: Boolean,
    networkCaptureOffLocally: Boolean? = null,
  ): Any? {
    val promise = FakePromise()
    module.setupNativeSdkOnUiThread(
      sessionId = UUID.randomUUID().toString(),
      sdkOptions = JavaOnlyMap.of("projectToken", projectToken, "host", "http://localhost:1"),
      sessionReplayEnabled = true,
      sdkReplayConfig =
        JavaOnlyMap.of("captureNetworkTelemetry", captureNetworkTelemetry).apply {
          networkCaptureOffLocally?.let { putBoolean("networkCaptureOffLocally", it) }
        },
      decideReplayConfig = null,
      nativeErrorTrackingAutocapture = false,
      androidNdkCrashes = false,
      fatalExceptionMarker = false,
      exceptionStepsConfig = null,
      pushConfig = null,
      promise = promise,
    )
    assertTrue(promise.resolved)
    return promise.value
  }

  private fun mismatch(recordsNetwork: Boolean) = JavaOnlyMap.of("projectMismatch", true, "recordsNetwork", recordsNetwork)

  @Test
  fun `setup tells JS about another project and whether that one records network requests`() {
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true

    assertEquals(mismatch(recordsNetwork = true), setupResult("phc_other", captureNetworkTelemetry = true))
    assertEquals(mismatch(recordsNetwork = false), setupResult("phc_other", captureNetworkTelemetry = false))
    assertEquals(mismatch(recordsNetwork = false), setupResult("phc_other", captureNetworkTelemetry = true))
    assertNull(setupResult("phc_running", captureNetworkTelemetry = true))
  }

  @Test
  fun `JS capture of another project leaves network capture on, but still replaces it for its own project`() {
    val forwarder = PosthogReactNativePlugin.networkForwarder
    forwarder.captureNetworkTelemetry = true

    assertEquals(
      mismatch(recordsNetwork = true),
      setupResult("phc_other", captureNetworkTelemetry = false, networkCaptureOffLocally = false),
    )
    assertTrue(forwarder.captureNetworkTelemetry)

    setupResult("phc_running", captureNetworkTelemetry = false, networkCaptureOffLocally = false)
    assertFalse(forwarder.captureNetworkTelemetry)
  }

  @Test
  fun `networkCaptureOffLocally turns network capture off on project mismatch`() {
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true

    assertEquals(
      mismatch(recordsNetwork = false),
      setupResult("phc_other", captureNetworkTelemetry = false, networkCaptureOffLocally = true),
    )
  }

  private fun turnOffNetworkRecording(): Any? = FakePromise().also { module.turnOffNetworkRecordingOnUiThread(it) }.value

  @Test
  fun `turnOffNetworkRecording turns network capture off, also after a mismatch`() {
    val forwarder = PosthogReactNativePlugin.networkForwarder
    for (projectToken in listOf("phc_running", "phc_other")) {
      forwarder.captureNetworkTelemetry = true
      setupResult(projectToken, captureNetworkTelemetry = true)
      assertEquals(projectToken == "phc_running", PosthogReactNativePlugin.bridgesIdentity)
      assertTrue(forwarder.captureNetworkTelemetry)

      assertEquals(true, turnOffNetworkRecording())
      assertFalse(forwarder.captureNetworkTelemetry)
      assertEquals(true, turnOffNetworkRecording())
    }
  }

  @Test
  fun `turnOffNetworkRecording turns network capture off before setup, but tells JS that no instance runs`() {
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true
    PostHog.close()

    assertEquals(false, turnOffNetworkRecording())
    assertFalse(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
  }

  @Test
  fun `leaves network capture on when sdkReplayConfig is null on project mismatch`() {
    PosthogReactNativePlugin.bridgesIdentity = true
    PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = true

    module.setupNativeSdkOnUiThread(
      sessionId = UUID.randomUUID().toString(),
      sdkOptions = JavaOnlyMap.of("projectToken", "phc_other", "host", "http://localhost:1"),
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
    assertTrue(PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry)
  }
}
