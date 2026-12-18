package com.posthogreactnativeplugin

import android.content.ContextWrapper
import android.content.SharedPreferences
import com.facebook.react.bridge.BridgeReactContext
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.internal.PostHogMemoryPreferences
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test

/** A session-only opt-in from JS memory persistence is never stored for the next launch. */
class MemoryConsentMirrorTest {
  private class PrefsContext : BridgeReactContext(ContextWrapper(null)) {
    val preferences = FakeSharedPreferences()

    override fun getSharedPreferences(
      name: String?,
      mode: Int,
    ): SharedPreferences = preferences
  }

  private val context = PrefsContext()
  private val module = PosthogReactNativePluginModule(context)

  @Before
  fun setUp() {
    PostHog.setup(
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = PostHogMemoryPreferences()
      },
    )
  }

  @After
  fun tearDown() {
    PosthogReactNativePlugin.mirrorsOptIn = true
    PostHog.close()
  }

  @Test
  fun `stores an opt-out for a session-only opt-in while native stays opted in`() {
    PosthogReactNativePlugin.mirrorsOptIn = false

    module.setOptOut(false, FakePromise())

    assertEquals(true, context.preferences.values[optOutMirrorKey("phc_test", "http://localhost:1")])
    assertFalse(PostHog.isOptOut())
  }

  @Test
  fun `stores the opt-in by default`() {
    module.setOptOut(false, FakePromise())

    assertEquals(false, context.preferences.values[optOutMirrorKey("phc_test", "http://localhost:1")])
  }
}
