package com.posthogreactnativeplugin

import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.PostHogIntegration
import com.posthog.PostHogInterface
import com.posthog.internal.PostHogMemoryPreferences
import com.posthog.internal.PostHogPreferences
import com.posthog.internal.PostHogSessionManager
import com.posthog.internal.replay.PostHogSessionReplayHandler
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import okhttp3.OkHttpClient
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class AdoptedInstanceTest {
  // Records the replay intent posthog-android reports: it calls these only while opted in.
  private class FakeReplay : PostHogIntegration, PostHogSessionReplayHandler {
    val requests = mutableListOf<String>()

    override fun install(postHog: PostHogInterface) {}

    override fun start(resumeCurrent: Boolean) {}

    override fun onStartRequested() {
      requests += "start"
    }

    override fun onStopRequested() {
      requests += "stop"
    }

    override fun stop() {}

    override fun isActive(): Boolean = false

    override fun debugProperties(): Map<String, Any> = emptyMap()

    override fun onEvent(
      event: String,
      properties: Map<String, Any>?,
    ) {}

    override fun onSessionIdChanged() {}
  }

  // Records the consent state at the moment reset() clears the stored identity.
  private class RecordingPreferences(
    private val delegate: PostHogMemoryPreferences = PostHogMemoryPreferences(),
  ) : PostHogPreferences by delegate {
    var optedOutAtClear: Boolean? = null

    override fun clear(except: List<String>) {
      optedOutAtClear = PostHog.isOptOut()
      delegate.clear(except)
    }
  }

  private val replay = FakeReplay()
  private val preferences = RecordingPreferences()

  private fun setUp(
    optOut: Boolean,
    sessionReplay: Boolean,
  ) {
    val config =
      PostHogConfig("phc_test", "http://localhost:1").apply {
        this.optOut = optOut
        this.sessionReplay = sessionReplay
        preloadFeatureFlags = false
        cachePreferences = preferences
        addIntegration(replay)
      }
    PostHog.setup(config)
    replay.requests.clear()
  }

  private fun adopt(
    optOut: Boolean?,
    sessionReplayEnabled: Boolean,
    ownsInstance: Boolean = true,
    sessionId: UUID = UUID.randomUUID(),
    distinctId: String = PostHog.distinctId(),
  ) = reconcileAdoptedInstance(
    ownsInstance = ownsInstance,
    cachePreferences = preferences,
    sessionId = sessionId,
    distinctId = distinctId,
    anonymousId = PostHog.getAnonymousId(),
    optOut = optOut,
    sessionReplayEnabled = sessionReplayEnabled,
  )

  @After
  fun tearDown() {
    PostHog.close()
  }

  @Test
  fun `opting in with replay off doesn't restart the replay armed while opted out`() {
    setUp(optOut = true, sessionReplay = true)

    adopt(optOut = false, sessionReplayEnabled = false)

    assertFalse(PostHog.isOptOut())
    assertEquals("stop", replay.requests.last())
  }

  @Test
  fun `opting in with replay on starts replay that wasn't armed while opted out`() {
    setUp(optOut = true, sessionReplay = false)

    adopt(optOut = false, sessionReplayEnabled = true)

    assertFalse(PostHog.isOptOut())
    assertEquals("start", replay.requests.last())
  }

  @Test
  fun `opting out with replay on keeps it armed for the next opt-in`() {
    setUp(optOut = false, sessionReplay = true)

    adopt(optOut = true, sessionReplayEnabled = true)
    PostHog.optIn()

    assertFalse(replay.requests.contains("stop"))
  }

  @Test
  fun `opting out with replay off clears the intent before opting out`() {
    setUp(optOut = false, sessionReplay = true)

    adopt(optOut = true, sessionReplayEnabled = false)

    assertTrue(PostHog.isOptOut())
    assertEquals(listOf("stop"), replay.requests)
  }

  @Test
  fun `an app-owned instance keeps the JS session id when the user changes`() {
    setUp(optOut = false, sessionReplay = false)
    setIdentify(preferences, "user-a", PostHog.getAnonymousId())
    val jsSessionId = UUID.randomUUID()
    PostHogSessionManager.setSessionId(jsSessionId)

    adopt(optOut = null, sessionReplayEnabled = false, ownsInstance = false, sessionId = jsSessionId, distinctId = "user-b")

    assertEquals("user-b", PostHog.distinctId())
    assertEquals(jsSessionId, PostHogSessionManager.getActiveSessionId())
    assertTrue(replay.requests.isEmpty())
  }

  @Test
  fun `an opted-out app-owned instance keeps the JS session id when opting in`() {
    setUp(optOut = true, sessionReplay = true)
    val jsSessionId = UUID.randomUUID()
    PostHogSessionManager.setSessionId(jsSessionId)

    adopt(optOut = false, sessionReplayEnabled = false, ownsInstance = false, sessionId = jsSessionId)

    assertFalse(PostHog.isOptOut())
    assertEquals(jsSessionId, PostHogSessionManager.getActiveSessionId())
  }

  @Test
  fun `opting out while the user changes opts out before reset() runs`() {
    setUp(optOut = false, sessionReplay = false)
    setIdentify(preferences, "user-a", PostHog.getAnonymousId())

    adopt(optOut = true, sessionReplayEnabled = false, distinctId = "user-b")

    assertEquals(true, preferences.optedOutAtClear)
    assertTrue(PostHog.isOptOut())
    assertEquals("user-b", PostHog.distinctId())
  }

  @Test
  fun `an omitted opt-out keeps the native consent`() {
    setUp(optOut = true, sessionReplay = false)
    adopt(optOut = null, sessionReplayEnabled = false)
    assertTrue(PostHog.isOptOut())

    PostHog.close()
    setUp(optOut = false, sessionReplay = false)
    adopt(optOut = null, sessionReplayEnabled = false)
    assertFalse(PostHog.isOptOut())
  }

  @Test
  fun `loadFlags requests flags for the same user`() {
    val flagsRequested = CountDownLatch(1)
    val config =
      PostHogConfig("phc_test", "http://localhost:1").apply {
        preloadFeatureFlags = false
        cachePreferences = preferences
        httpClient =
          OkHttpClient
            .Builder()
            .addInterceptor { chain ->
              if (chain.request().url.encodedPath.contains("flags")) flagsRequested.countDown()
              throw IOException("offline")
            }.build()
      }
    PostHog.setup(config)

    reconcileAdoptedInstance(
      ownsInstance = true,
      cachePreferences = preferences,
      sessionId = UUID.randomUUID(),
      distinctId = PostHog.distinctId(),
      anonymousId = PostHog.getAnonymousId(),
      optOut = null,
      sessionReplayEnabled = false,
      loadFlags = true,
    )

    assertTrue(flagsRequested.await(5, TimeUnit.SECONDS))
  }

  @Test
  fun `the plugin's own instance must match the token and host`() {
    val own = PostHogConfig("phc_test", "https://us.i.posthog.com")

    assertTrue(isSameProjectAsRunning(own, own, " phc_test ", "HTTPS://us.i.posthog.com/"))
    assertFalse(isSameProjectAsRunning(own, own, "phc_test", "https://eu.i.posthog.com"))
    assertFalse(isSameProjectAsRunning(own, own, "phc_other", "https://us.i.posthog.com"))
    assertFalse(isSameProjectAsRunning(null, null, "phc_test", "https://us.i.posthog.com"))
  }

  @Test
  fun `a blank host matches the default host`() {
    val own = PostHogConfig("phc_test", PostHogConfig.DEFAULT_HOST)

    assertTrue(isSameProjectAsRunning(own, own, "phc_test", "  "))
  }

  @Test
  fun `an app-owned instance must match only the token`() {
    val appOwned = PostHogConfig("phc_test", "https://proxy.example.com")

    assertTrue(isSameProjectAsRunning(appOwned, null, "phc_test", "https://us.i.posthog.com"))
    assertFalse(isSameProjectAsRunning(appOwned, null, "phc_other", "https://proxy.example.com"))
  }
}
