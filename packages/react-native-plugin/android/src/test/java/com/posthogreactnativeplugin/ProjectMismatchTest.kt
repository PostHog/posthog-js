package com.posthogreactnativeplugin

import android.content.ContextWrapper
import android.content.SharedPreferences
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.WritableMap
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

/** A JS reload that brings another project leaves the running instance alone, except for an opt-out. */
class ProjectMismatchTest {
  private class FakePromise : Promise {
    var resolved = false
    var rejectedCode: String? = null

    override fun resolve(value: Any?) {
      resolved = true
    }

    private fun rejected(code: String?) {
      rejectedCode = code ?: ""
    }

    override fun reject(
      code: String,
      message: String?,
    ) = rejected(code)

    override fun reject(
      code: String,
      throwable: Throwable?,
    ) = rejected(code)

    override fun reject(
      code: String,
      message: String?,
      throwable: Throwable?,
    ) = rejected(code)

    override fun reject(throwable: Throwable) = rejected(null)

    override fun reject(
      throwable: Throwable,
      userInfo: WritableMap,
    ) = rejected(null)

    override fun reject(
      code: String,
      userInfo: WritableMap,
    ) = rejected(code)

    override fun reject(
      code: String,
      throwable: Throwable?,
      userInfo: WritableMap,
    ) = rejected(code)

    override fun reject(
      code: String,
      message: String?,
      userInfo: WritableMap,
    ) = rejected(code)

    override fun reject(
      code: String?,
      message: String?,
      throwable: Throwable?,
      userInfo: WritableMap?,
    ) = rejected(code)

    override fun reject(message: String) = rejected(null)
  }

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
  }

  @After
  fun tearDown() {
    PosthogReactNativePlugin.bridgesIdentity = true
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

    assertEquals(true, context.preferences.values["optOut"])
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
}
