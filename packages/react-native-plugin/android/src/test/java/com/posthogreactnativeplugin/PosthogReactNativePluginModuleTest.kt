package com.posthogreactnativeplugin

import com.facebook.react.bridge.JavaOnlyMap
import com.posthog.PostHogEvent
import com.posthog.android.PostHogAndroidConfig
import com.posthog.android.replay.PostHogScreenshotColorMode
import com.posthog.android.replay.PostHogSessionReplayConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.After
import org.junit.Test
import java.util.Date

class PosthogReactNativePluginModuleTest {
  @After
  fun resetAppBeforeSend() {
    PosthogReactNativePlugin.resetAppBeforeSendForTesting()
  }

  @Test
  fun `React Native defaults leave lifecycle, screens, surveys and consent to JS`() {
    val config = PostHogAndroidConfig("phc_test", "https://us.i.posthog.com")

    config.applyReactNativeDefaults()

    assertFalse(config.captureApplicationLifecycleEvents)
    assertFalse(config.captureScreenViews)
    assertFalse(config.captureDeepLinks)
    assertFalse(config.surveys)
    assertFalse(config.persistOptOut)
    assertFalse(config.detectAppLanguage)
  }

  @Test
  fun `JVM and NDK crash capture are configured independently`() {
    for (nativeAutocapture in listOf(true, false)) {
      for (androidNdkCrashes in listOf(true, false)) {
        val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
        config.errorTrackingConfig.autoCapture = !nativeAutocapture
        config.errorTrackingConfig.captureNativeCrashes = !androidNdkCrashes

        config.applyErrorTrackingConfig(nativeAutocapture, androidNdkCrashes)

        assertEquals(nativeAutocapture, config.errorTrackingConfig.autoCapture)
        assertEquals(androidNdkCrashes, config.errorTrackingConfig.captureNativeCrashes)
      }
    }
  }

  @Test
  fun `touch capture defaults to true when omitted or malformed`() {
    for (map in listOf(null, JavaOnlyMap(), JavaOnlyMap.of("captureTouches", null), JavaOnlyMap.of("captureTouches", "false"))) {
      assertTrue(getBoolean(map, "captureTouches", true))
    }
  }

  @Test
  fun `touch capture reads explicit true and false`() {
    for (value in listOf(true, false)) {
      assertEquals(value, getBoolean(JavaOnlyMap.of("captureTouches", value), "captureTouches", true))
    }
  }

  @Test
  fun `screenshot mask alignment verification defaults to false when omitted`() {
    assertFalse(getBoolean(JavaOnlyMap(), "verifyScreenshotMaskAlignment", false))
  }

  @Test
  fun `screenshot mask alignment verification reads true`() {
    val sdkReplayConfig = JavaOnlyMap.of("verifyScreenshotMaskAlignment", true)

    assertTrue(getBoolean(sdkReplayConfig, "verifyScreenshotMaskAlignment", false))
  }

  @Test
  fun `omitted or malformed screenshot settings preserve native defaults`() {
    val maps =
      listOf(
        null,
        JavaOnlyMap(),
        JavaOnlyMap.of("screenshotScale", null, "screenshotCompressionQuality", null, "screenshotColorMode", null),
        JavaOnlyMap.of("screenshotScale", "half", "screenshotCompressionQuality", true, "screenshotColorMode", "unknown"),
      )
    for (map in maps) {
      val config = PostHogSessionReplayConfig()

      applyScreenshotConfig(map, config)

      assertNull(config.screenshotScale)
      assertEquals(30, config.screenshotCompressionQuality)
      assertEquals(PostHogScreenshotColorMode.ARGB_8888, config.screenshotColorMode)
    }
  }

  @Test
  fun `screenshot scale is independent and uses native clamping without float overflow`() {
    val cases = listOf(1.0 to 1f, 0.5 to 0.5f, 0.0 to 0.1f, -Double.MAX_VALUE to 0.1f, Double.MAX_VALUE to 1f)
    for ((value, expected) in cases) {
      val config = PostHogSessionReplayConfig()

      applyScreenshotConfig(JavaOnlyMap.of("screenshotScale", value), config)

      assertEquals(expected, config.screenshotScale)
      assertEquals(30, config.screenshotCompressionQuality)
      assertEquals(PostHogScreenshotColorMode.ARGB_8888, config.screenshotColorMode)
    }
  }

  @Test
  fun `non-finite screenshot scale preserves the native default`() {
    for (value in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY)) {
      val config = PostHogSessionReplayConfig()

      applyScreenshotConfig(JavaOnlyMap.of("screenshotScale", value), config)

      assertNull(config.screenshotScale)
    }
  }

  @Test
  fun `compression quality is independent and uses native clamping`() {
    val cases = listOf(0.0 to 0, 80.9 to 80, -Double.MAX_VALUE to 0, Double.MAX_VALUE to 100)
    for ((value, expected) in cases) {
      val config = PostHogSessionReplayConfig()

      applyScreenshotConfig(JavaOnlyMap.of("screenshotCompressionQuality", value), config)

      assertEquals(expected, config.screenshotCompressionQuality)
      assertNull(config.screenshotScale)
      assertEquals(PostHogScreenshotColorMode.ARGB_8888, config.screenshotColorMode)
    }
  }

  @Test
  fun `non-finite quality preserves the native default without dropping other settings`() {
    for (value in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY)) {
      val config = PostHogSessionReplayConfig()

      applyScreenshotConfig(JavaOnlyMap.of("screenshotCompressionQuality", value, "screenshotScale", 0.5), config)

      assertEquals(30, config.screenshotCompressionQuality)
      assertEquals(0.5f, config.screenshotScale)
    }
  }

  @Test
  fun `screenshot controls can be combined`() {
    val config = PostHogSessionReplayConfig()
    val map = JavaOnlyMap.of("screenshotScale", 0.5, "screenshotCompressionQuality", 50.0, "screenshotColorMode", "RGB_565")

    applyScreenshotConfig(map, config)

    assertEquals(0.5f, config.screenshotScale)
    assertEquals(50, config.screenshotCompressionQuality)
    assertEquals(PostHogScreenshotColorMode.RGB_565, config.screenshotColorMode)
  }

  @Test
  fun `ARGB color mode can be selected explicitly`() {
    val config = PostHogSessionReplayConfig().apply { screenshotColorMode = PostHogScreenshotColorMode.RGB_565 }

    applyScreenshotConfig(JavaOnlyMap.of("screenshotColorMode", "ARGB_8888"), config)

    assertEquals(PostHogScreenshotColorMode.ARGB_8888, config.screenshotColorMode)
  }

  @Test
  fun `a JS minimum duration reaches the replay integration as a Long`() {
    val received = mutableListOf<Long?>()

    applySessionReplayMinimumDuration(5000.0) { received.add(it) }

    assertEquals(listOf<Long?>(5000L), received)
  }

  @Test
  fun `a null minimum duration reaches the replay integration as null`() {
    val received = mutableListOf<Long?>()

    applySessionReplayMinimumDuration(null) { received.add(it) }

    assertEquals(listOf<Long?>(null), received)
  }

  @Test
  fun `minimum duration options convert null or missing to null and a number to a Double`() {
    assertNull(minimumDurationFromOptions(JavaOnlyMap.of("minimumDurationMs", null)))
    assertNull(minimumDurationFromOptions(JavaOnlyMap()))
    assertEquals(5000.0, minimumDurationFromOptions(JavaOnlyMap.of("minimumDurationMs", 5000.0))!!, 0.0)
  }

  @Test
  fun `a minimum duration without a replay integration does not throw`() {
    applySessionReplayMinimumDuration(5000.0, null)
  }

  @Test
  fun `iso 8601 timestamps from JS round-trip to the same instant`() {
    val parsed = parseIso8601("2026-09-22T10:11:12.134Z")
    assertNotNull(parsed)
    assertEquals(1790071872134L, parsed!!.time)
  }

  @Test
  fun `malformed or empty timestamps are rejected rather than defaulting to now`() {
    for (value in listOf("", "not-a-date", "2026-09-22", "2026-09-22T10:11:12Z", "2026-13-45T99:99:99.999Z")) {
      assertNull("expected $value to be rejected", parseIso8601(value))
    }
  }

  @Test
  fun `a JS timestamp keeps its age when moved onto the SDK clock`() {
    val crashedAt = Date(1_000_000L)

    // The device clock reads 2 s after the crash; network time is 90 s behind the device clock.
    val moved = toSdkClock(crashedAt, deviceNowMs = 1_002_000L, sdkNowMs = 912_000L)

    assertEquals(910_000L, moved.time)
  }

  @Test
  fun `a JS timestamp is unchanged when both clocks agree`() {
    val crashedAt = Date(1_000_000L)

    assertEquals(crashedAt.time, toSdkClock(crashedAt, deviceNowMs = 1_000_500L, sdkNowMs = 1_000_500L).time)
  }

  private fun nativeExceptionEvent(name: String = "\$exception") =
    PostHogEvent(
      name,
      "distinct-id",
      properties =
        mutableMapOf(
          "\$process_person_profile" to false,
          "\$is_identified" to false,
          "\$recording_status" to "active",
        ),
    )

  @Test
  fun `JS fatal capture keeps the person processing values JS decided`() {
    val jsProperties =
      mapOf<String, Any>(
        "\$process_person_profile" to true,
        "\$is_identified" to true,
        "\$recording_status" to "disabled",
      )

    val event =
      withJsFatalCaptureProperties(jsProperties) {
        restoreJsFatalCaptureProperties(nativeExceptionEvent())
      }

    assertEquals(true, event.properties!!["\$process_person_profile"])
    assertEquals(true, event.properties!!["\$is_identified"])
    // Only the person keys are JS's; everything else keeps the native SDK's precedence.
    assertEquals("active", event.properties!!["\$recording_status"])
  }

  @Test
  fun `JS fatal capture drops person processing values JS set to null`() {
    // Mirrors `ReadableMap.toHashMap()`, whose values can be null despite the cast.
    @Suppress("UNCHECKED_CAST")
    val jsProperties = mapOf("\$process_person_profile" to null, "\$is_identified" to true) as Map<String, Any>

    val event =
      withJsFatalCaptureProperties(jsProperties) {
        restoreJsFatalCaptureProperties(nativeExceptionEvent())
      }

    assertFalse(event.properties!!.containsKey("\$process_person_profile"))
    assertEquals(true, event.properties!!["\$is_identified"])
  }

  @Test
  fun `events outside the JS fatal capture keep native person processing values`() {
    val jsProperties = mapOf<String, Any>("\$process_person_profile" to true, "\$is_identified" to true)

    withJsFatalCaptureProperties(jsProperties) {}
    val afterCapture = restoreJsFatalCaptureProperties(nativeExceptionEvent())
    val otherEvent =
      withJsFatalCaptureProperties(jsProperties) {
        restoreJsFatalCaptureProperties(nativeExceptionEvent("other event"))
      }

    for (event in listOf(afterCapture, otherEvent)) {
      assertEquals(false, event.properties!!["\$process_person_profile"])
      assertEquals(false, event.properties!!["\$is_identified"])
    }
  }

  private fun javascriptCrashEvent(message: String = "Error: boom, stack:\nfoo@1:2") =
    PostHogEvent(
      "\$exception",
      "distinct-id",
      properties =
        mutableMapOf(
          "\$exception_list" to
            listOf(
              mapOf("type" to "JavascriptException", "module" to "com.facebook.react.common", "value" to message),
            ),
        ),
    )

  @Test
  fun `native JavascriptException is kept when the JS layer did not see the crash`() {
    assertNotNull(dropJsHandledFatalCrash(javascriptCrashEvent()))
  }

  @Test
  fun `native JavascriptException is dropped once after the JS layer saw the crash`() {
    markJsFatalHandled("Error: boom")

    assertNull(dropJsHandledFatalCrash(javascriptCrashEvent()))
    assertNotNull(dropJsHandledFatalCrash(javascriptCrashEvent()))
  }

  @Test
  fun `a marked fatal that never crashed does not hide a later different crash`() {
    markJsFatalHandled("Error: recovered")

    assertNotNull(dropJsHandledFatalCrash(javascriptCrashEvent("Error: render crash\n\nThis error is located at:\n    at App")))
    assertNotNull(dropJsHandledFatalCrash(javascriptCrashEvent("Error: recovered, stack:\nfoo@1:2")))
  }

  @Test
  fun `a recovered fatal without a message does not hide a later render crash`() {
    markJsFatalHandled("Error: ")

    assertNotNull(dropJsHandledFatalCrash(javascriptCrashEvent("Error: render crash\n\nThis error is located at:\n    at App")))
  }

  @Test
  fun `a fatal without a message is dropped as a duplicate`() {
    markJsFatalHandled("Error: ")
    assertNull(dropJsHandledFatalCrash(javascriptCrashEvent("Error: , js engine: hermes, stack:\nfoo@1:2")))

    markJsFatalHandled("")
    assertNull(dropJsHandledFatalCrash(javascriptCrashEvent(", js engine: hermes, stack:\nfoo@1:2")))
  }

  @Test
  fun `a short marker does not match a report whose message only starts with it`() {
    markJsFatalHandled("1")

    assertNotNull(dropJsHandledFatalCrash(javascriptCrashEvent("10 apples, stack:\nfoo@1:2")))
  }

  @Test
  fun `a truncated marker matches the start of a longer message`() {
    val message = "Error: " + "x".repeat(73)
    markJsFatalHandled(message)

    assertNull(dropJsHandledFatalCrash(javascriptCrashEvent(message + "yz, stack:\nfoo@1:2")))
  }

  @Test
  fun `the first of two fatals marked before the crash is dropped`() {
    markJsFatalHandled("Error: first")
    markJsFatalHandled("Error: second")

    assertNull(dropJsHandledFatalCrash(javascriptCrashEvent("Error: first, stack:\nfoo@1:2")))
  }

  @Test
  fun `the JS crash marker is not consumed by other exceptions`() {
    markJsFatalHandled("Error: boom")

    assertNotNull(dropJsHandledFatalCrash(nativeExceptionEvent()))
    assertNull(dropJsHandledFatalCrash(javascriptCrashEvent()))
  }

  // Mirrors PostHogStateless.runBeforeSend, which carries options onto a copy a hook returns.
  private fun PostHogAndroidConfig.runBeforeSend(event: PostHogEvent): PostHogEvent? {
    var current = event
    for (hook in beforeSendList) {
      val next = hook.run(current) ?: return null
      if (next !== current && next.options == null) next.options = current.options
      current = next
    }
    return current
  }

  @Test
  fun `app hooks run after the plugin's, in the order they were added`() {
    val seen = mutableListOf<String>()
    PosthogReactNativePlugin.addBeforeSend { event ->
      seen.add("first:${event.properties!!["\$is_identified"]}")
      event
    }
    PosthogReactNativePlugin.addBeforeSend { event ->
      seen.add("second")
      event
    }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    withJsFatalCaptureProperties(mapOf<String, Any>("\$is_identified" to true)) {
      config.runBeforeSend(nativeExceptionEvent())
    }

    // The first hook sees the value JS decided, which the plugin's hook restored.
    assertEquals(listOf("first:true", "second"), seen)
  }

  @Test
  fun `app hooks don't see a native re-report the plugin drops`() {
    var calls = 0
    PosthogReactNativePlugin.addBeforeSend { event ->
      calls++
      event
    }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)
    markJsFatalHandled("Error: boom")

    assertNull(config.runBeforeSend(javascriptCrashEvent()))
    assertEquals(0, calls)
  }

  @Test
  fun `an app hook can drop a native crash`() {
    PosthogReactNativePlugin.addBeforeSend { event -> if (event.event == "\$exception") null else event }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    assertNull(config.runBeforeSend(nativeExceptionEvent("\$exception")))
    assertNotNull(config.runBeforeSend(nativeExceptionEvent("other event")))
  }

  @Test
  fun `an app hook added after setup applies to later events`() {
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    PosthogReactNativePlugin.addBeforeSend { event -> if (event.event == "\$exception") null else event }

    assertNull(config.runBeforeSend(nativeExceptionEvent("\$exception")))
  }

  @Test
  fun `a copying app hook keeps event options for later app hooks`() {
    var seenProcessPersonProfile: Any? = "unset"
    PosthogReactNativePlugin.addBeforeSend { event -> event.copy(properties = mutableMapOf("allowed" to true)) }
    PosthogReactNativePlugin.addBeforeSend { event ->
      seenProcessPersonProfile = event.options?.get("process_person_profile")
      event.options = (event.options ?: mutableMapOf()).apply { put("disable_skew_correction", true) }
      event
    }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    val event = nativeExceptionEvent().also { it.options = mutableMapOf("process_person_profile" to false) }
    val result = config.runBeforeSend(event)

    assertEquals(false, seenProcessPersonProfile)
    assertEquals(false, result?.options?.get("process_person_profile"))
    assertEquals(true, result?.options?.get("disable_skew_correction"))
  }

  @Test
  fun `options set by an app hook survive a later copying app hook`() {
    PosthogReactNativePlugin.addBeforeSend { event ->
      event.copy().also { it.options = mutableMapOf("process_person_profile" to false) }
    }
    PosthogReactNativePlugin.addBeforeSend { event -> event.copy(properties = mutableMapOf("allowed" to true)) }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    val result = config.runBeforeSend(nativeExceptionEvent())

    assertEquals(mapOf<String, Any?>("process_person_profile" to false), result?.options)
  }

  @Test
  fun `an app hook can clear event options after an earlier copying app hook`() {
    PosthogReactNativePlugin.addBeforeSend { event -> event.copy(properties = mutableMapOf("allowed" to true)) }
    PosthogReactNativePlugin.addBeforeSend { event ->
      event.options = null
      event
    }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    val event = nativeExceptionEvent().also { it.options = mutableMapOf("process_person_profile" to false) }
    val result = config.runBeforeSend(event)

    assertNull(result?.options)
  }

  @Test
  fun `an app hook that drops or throws stops later app hooks`() {
    var laterCalls = 0
    var mode = "drop"
    PosthogReactNativePlugin.addBeforeSend { _ ->
      when (mode) {
        "drop" -> null
        else -> throw IllegalStateException("filter failed")
      }
    }
    PosthogReactNativePlugin.addBeforeSend { event ->
      laterCalls++
      event
    }
    val config = PostHogAndroidConfig("api-key", "https://us.i.posthog.com")
    config.applyBeforeSend(fatalExceptionMarker = true)

    assertNull(config.runBeforeSend(nativeExceptionEvent()))
    mode = "throw"
    var threw = false
    try {
      config.runBeforeSend(nativeExceptionEvent())
    } catch (_: IllegalStateException) {
      threw = true
    }

    assertTrue(threw)
    assertEquals(0, laterCalls)
  }

  @Test
  fun `a different user after reload is another user, an anonymous login or the same user is not`() {
    assertTrue(isAnotherUser("user-a", "anon-1", distinctId = "anon-2", anonymousId = "anon-2"))
    assertTrue(isAnotherUser("user-a", "anon-1", distinctId = "user-b", anonymousId = "anon-1"))
    assertFalse(isAnotherUser("anon-1", "anon-1", distinctId = "user-b", anonymousId = "anon-1"))
    assertFalse(isAnotherUser("user-a", "anon-1", distinctId = "user-a", anonymousId = "anon-1"))
    assertFalse(isAnotherUser("", "", distinctId = "user-a", anonymousId = "anon-1"))
  }

  @Test
  fun `an anonymous native user is never another user`() {
    assertFalse(isAnotherUser("anon-native", "anon-native", distinctId = "anon-js", anonymousId = "anon-js"))
    assertFalse(isAnotherUser("anon-1", "anon-1", distinctId = "anon-2", anonymousId = "anon-2"))
    assertFalse(isAnotherUser("anon-native", "anon-native", distinctId = "user-b", anonymousId = "anon-js"))
  }

  @Test
  fun `hosts match regardless of case and trailing slashes`() {
    assertTrue(isSameHost("https://us.i.posthog.com", "https://us.i.posthog.com"))
    assertTrue(isSameHost("https://us.i.posthog.com/", "https://us.i.posthog.com"))
    assertTrue(isSameHost("https://US.i.PostHog.com", "https://us.i.posthog.com//"))
  }

  @Test
  fun `different hosts don't match`() {
    assertFalse(isSameHost("https://us.i.posthog.com", "https://eu.i.posthog.com"))
    assertFalse(isSameHost("https://us.i.posthog.com", "https://proxy.example.com"))
    assertFalse(isSameHost("http://us.i.posthog.com", "https://us.i.posthog.com"))
  }
}
