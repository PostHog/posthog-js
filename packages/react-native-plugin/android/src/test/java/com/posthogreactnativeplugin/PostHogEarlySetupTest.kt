package com.posthogreactnativeplugin

import android.content.ContextWrapper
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
  fun `builds the config from the manifest keys and the mirrored opt-out`() {
    val config =
      buildEarlyConfig(
        mapOf(
          token to " phc_test ",
          "com.posthog.posthog.POSTHOG_HOST" to " https://eu.i.posthog.com ",
          "com.posthog.posthog.DEBUG" to true,
          "com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_OPENED" to false,
          "com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_SUBSCRIPTIONS" to false,
        ),
        mirroredOptOut = false,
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
    val config = buildEarlyConfig(mapOf(token to "phc_test", "com.posthog.posthog.POSTHOG_HOST" to " "), mirroredOptOut = true)!!

    assertEquals(PostHogConfig.DEFAULT_HOST, config.host)
    assertFalse(config.debug)
    assertTrue(config.optOut)
    assertTrue(config.capturePushNotificationOpened)
    assertTrue(config.capturePushNotificationSubscriptions)
  }

  @Test
  fun `builds nothing without a project token`() {
    assertNull(buildEarlyConfig(mapOf(token to " "), mirroredOptOut = false))
    assertNull(buildEarlyConfig(emptyMap(), mirroredOptOut = false))
  }

  @Test
  fun `early setup keys are active with a token unless AUTO_INIT is false`() {
    assertTrue(earlySetupKeysActive(mapOf(token to "phc_test")))
    assertTrue(earlySetupKeysActive(mapOf(token to "phc_test", "com.posthog.posthog.AUTO_INIT" to true)))
    assertFalse(earlySetupKeysActive(mapOf(token to "phc_test", "com.posthog.posthog.AUTO_INIT" to false)))
    assertFalse(earlySetupKeysActive(mapOf(token to " ")))
    assertFalse(earlySetupKeysActive(emptyMap()))
  }

  private fun isNativeSetUp(): Any? {
    val promise = FakePromise()
    PosthogReactNativePluginModule(BridgeReactContext(ContextWrapper(null))).isNativeSetUp(promise)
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
  fun `isNativeSetUp is false for an instance app code set up`() {
    PostHog.setup(PostHogConfig("phc_test", "http://localhost:1").apply { cachePreferences = PostHogMemoryPreferences() })

    assertEquals(false, isNativeSetUp())
  }
}
