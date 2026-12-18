package com.posthogreactnativeplugin

import android.content.ContextWrapper
import android.content.SharedPreferences
import com.facebook.react.bridge.BridgeReactContext
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.android.PostHogAndroidConfig
import com.posthog.internal.PostHogMemoryPreferences
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PostHogEarlySetupTest {
  private val token = "com.posthog.posthog.PROJECT_TOKEN"

  @After
  fun tearDown() {
    PosthogReactNativePlugin.ownConfig = null
    PostHog.close()
  }

  @Test
  fun `builds the config from the manifest keys`() {
    val config =
      buildEarlyConfig(
        mapOf(
          token to " phc_test ",
          "com.posthog.posthog.POSTHOG_HOST" to " https://eu.i.posthog.com ",
          "com.posthog.posthog.DEBUG" to true,
          "com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_OPENED" to false,
          "com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_SUBSCRIPTIONS" to false,
        ),
      )!!

    assertEquals("phc_test", config.projectToken)
    assertEquals("https://eu.i.posthog.com", config.host)
    assertTrue(config.debug)
    assertFalse(config.optOut)
    assertFalse(config.persistOptOut)
    assertFalse(config.preloadFeatureFlags)
    assertFalse(config.surveys)
    assertFalse(config.capturePushNotificationOpened)
    assertFalse(config.capturePushNotificationSubscriptions)
    assertEquals("posthog-react-native", config.sdkName)
  }

  @Test
  fun `defaults the host, debug and push flags`() {
    val config = buildEarlyConfig(mapOf(token to "phc_test", "com.posthog.posthog.POSTHOG_HOST" to " "))!!

    assertEquals(PostHogConfig.DEFAULT_HOST, config.host)
    assertFalse(config.debug)
    assertTrue(config.capturePushNotificationOpened)
    assertTrue(config.capturePushNotificationSubscriptions)
  }

  @Test
  fun `builds nothing without a project token`() {
    assertNull(buildEarlyConfig(mapOf(token to " ")))
    assertNull(buildEarlyConfig(emptyMap()))
  }

  @Test
  fun `early setup keys are active with a token unless AUTO_INIT is false`() {
    assertTrue(earlySetupKeysActive(mapOf(token to "phc_test")))
    assertTrue(earlySetupKeysActive(mapOf(token to "phc_test", "com.posthog.posthog.AUTO_INIT" to true)))
    assertFalse(earlySetupKeysActive(mapOf(token to "phc_test", "com.posthog.posthog.AUTO_INIT" to false)))
    assertFalse(earlySetupKeysActive(mapOf(token to " ")))
    assertFalse(earlySetupKeysActive(emptyMap()))
  }

  private fun isNativeSetUp(
    projectToken: String = "phc_test",
    host: String = "http://localhost:1",
  ): Any? {
    val promise = FakePromise()
    PosthogReactNativePluginModule(BridgeReactContext(ContextWrapper(null))).isNativeSetUp(projectToken, host, promise)
    return promise.value
  }

  @Test
  fun `isNativeSetUp is true for the plugin's own instance`() {
    val config = PostHogAndroidConfig("phc_test", "http://localhost:1").apply { cachePreferences = PostHogMemoryPreferences() }
    PostHog.setup(config)
    PosthogReactNativePlugin.ownConfig = config

    assertEquals(true, isNativeSetUp())
  }

  @Test
  fun `isNativeSetUp is false for another project or host than the plugin's own instance`() {
    val config = PostHogAndroidConfig("phc_test", "http://localhost:1").apply { cachePreferences = PostHogMemoryPreferences() }
    PostHog.setup(config)
    PosthogReactNativePlugin.ownConfig = config

    assertEquals(false, isNativeSetUp(projectToken = "phc_other"))
    assertEquals(false, isNativeSetUp(host = "https://eu.i.posthog.com"))
  }

  @Test
  fun `the opt-out mirror is scoped to the project and host`() {
    val context =
      object : ContextWrapper(null) {
        val preferences = FakeSharedPreferences()

        override fun getSharedPreferences(
          name: String?,
          mode: Int,
        ): SharedPreferences = preferences
      }

    writeOptOutMirror(context, "phc_other", PostHogConfig.DEFAULT_HOST, false)
    writeOptOutMirror(context, "phc_early", "https://eu.i.posthog.com", false)

    assertNull(readOptOutMirror(context, "phc_early", PostHogConfig.DEFAULT_HOST))
    assertEquals(false, readOptOutMirror(context, " phc_early ", "HTTPS://EU.I.POSTHOG.COM/"))
  }

  @Test
  fun `isNativeSetUp is false for an instance app code set up`() {
    PostHog.setup(PostHogConfig("phc_test", "http://localhost:1").apply { cachePreferences = PostHogMemoryPreferences() })

    assertEquals(false, isNativeSetUp())
  }
}
