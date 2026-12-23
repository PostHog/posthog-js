package com.posthogreactnativeplugin

import com.facebook.react.bridge.JavaOnlyMap
import com.posthog.internal.replay.RREvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PostHogReplayNetworkStateTrackerTest {
  private class Harness {
    var setUp = true
    var optedOut = false
    var replayActive = true
    var activeSessionId: String? = "session-1"
    var remoteTiming = true
    var remoteHeaders = true
    var remoteBody = true
    val capturedEvents = mutableListOf<RREvent>()
    val emittedStates = mutableListOf<ReplayNetworkCaptureState>()

    val tracker =
      PostHogReplayNetworkStateTracker(
        isSetUp = { setUp },
        isOptOut = { optedOut },
        isSessionReplayActive = { replayActive },
        getActiveSessionId = { activeSessionId },
        isRemoteNetworkTimingEnabled = { remoteTiming },
        isRemoteRecordHeadersEnabled = { remoteHeaders },
        isRemoteRecordBodyEnabled = { remoteBody },
        captureReplayEvents = { events ->
          capturedEvents.addAll(events)
          true
        },
        emitStateChange = { state -> emittedStates.add(state) },
      )
  }

  private fun sampleItem(): Map<String, Any> =
    mapOf(
      "name" to "https://api.example.com/items",
      "method" to "POST",
      "responseStatus" to 200L,
      "timestamp" to 1760000000000L,
      "duration" to 50L,
      "initiatorType" to "fetch",
      "entryType" to "resource",
      "requestHeaders" to mapOf("content-type" to "application/json"),
      "responseHeaders" to mapOf("content-type" to "application/json"),
      "requestBody" to "{\"a\":1}",
      "responseBody" to "{\"ok\":true}",
    )

  @Test
  fun `active start captures full record and strips headers or bodies when remote toggles turn off`() {
    val h = Harness()
    val state = h.tracker.recordSetup()
    assertTrue(state.replayActive)
    assertEquals(1, state.replayActivationGeneration)
    assertEquals(0, state.stopGeneration)

    assertTrue(
      h.tracker.validateAndCaptureWrapperRecord(
        requestItem = sampleItem(),
        timestampMs = 1760000000000L,
        sessionId = "session-1",
        startMirrorState = WrapperNetworkStartMirrorState.ACTIVE,
        startReplayActivationGeneration = 1,
        startStopGeneration = 0,
        startLifecycleGeneration = 1,
      ),
    )
    assertEquals(1, h.capturedEvents.size)

    // Remote turns off headers and bodies before receipt -> timing-only kept, payloads stripped.
    h.remoteHeaders = false
    h.remoteBody = false
    assertTrue(
      h.tracker.validateAndCaptureWrapperRecord(
        requestItem = sampleItem(),
        timestampMs = 1760000000100L,
        sessionId = "session-1",
        startMirrorState = WrapperNetworkStartMirrorState.ACTIVE,
        startReplayActivationGeneration = 1,
        startStopGeneration = 0,
        startLifecycleGeneration = 1,
      ),
    )
    assertEquals(2, h.capturedEvents.size)
    @Suppress("UNCHECKED_CAST")
    val data = h.capturedEvents[1].data as Map<String, Any>
    @Suppress("UNCHECKED_CAST")
    val payload = data["payload"] as Map<String, Any>
    @Suppress("UNCHECKED_CAST")
    val requests = payload["requests"] as List<Map<String, Any>>
    assertNull(requests[0]["requestHeaders"])
    assertNull(requests[0]["responseHeaders"])
    assertNull(requests[0]["requestBody"])
    assertNull(requests[0]["responseBody"])
  }

  @Test
  fun `active start drops record when replay stopped and restarted before receipt`() {
    val h = Harness()
    h.tracker.recordSetup()

    h.replayActive = false
    h.tracker.recordExplicitStop()
    h.replayActive = true
    val restarted = h.tracker.recordExplicitStart()
    assertEquals(2, restarted.replayActivationGeneration)
    assertEquals(1, restarted.stopGeneration)

    assertFalse(
      h.tracker.validateAndCaptureWrapperRecord(
        requestItem = sampleItem(),
        timestampMs = 1760000000000L,
        sessionId = "session-1",
        startMirrorState = WrapperNetworkStartMirrorState.ACTIVE,
        startReplayActivationGeneration = 1,
        startStopGeneration = 0,
        startLifecycleGeneration = 1,
      ),
    )
    assertTrue(h.capturedEvents.isEmpty())
  }

  @Test
  fun `unknown start strips payloads when stopGeneration is 0 and drops fail-closed when stopGeneration is greater than 0`() {
    val h = Harness()
    h.tracker.recordSetup()

    // No stop occurred -> timing-only allowed with payloads stripped.
    assertTrue(
      h.tracker.validateAndCaptureWrapperRecord(
        requestItem = sampleItem(),
        timestampMs = 1760000000000L,
        sessionId = "session-1",
        startMirrorState = WrapperNetworkStartMirrorState.UNKNOWN,
        startReplayActivationGeneration = null,
        startStopGeneration = null,
        startLifecycleGeneration = null,
      ),
    )
    assertEquals(1, h.capturedEvents.size)
    @Suppress("UNCHECKED_CAST")
    val data = h.capturedEvents[0].data as Map<String, Any>
    @Suppress("UNCHECKED_CAST")
    val payload = data["payload"] as Map<String, Any>
    @Suppress("UNCHECKED_CAST")
    val requests = payload["requests"] as List<Map<String, Any>>
    assertNull(requests[0]["requestHeaders"])
    assertNull(requests[0]["requestBody"])

    // Stop and restart occurred -> stopGeneration == 1 -> unknown start dropped fail-closed.
    h.replayActive = false
    h.tracker.recordExplicitStop()
    h.replayActive = true
    h.tracker.recordExplicitStart()

    assertFalse(
      h.tracker.validateAndCaptureWrapperRecord(
        requestItem = sampleItem(),
        timestampMs = 1760000000100L,
        sessionId = "session-1",
        startMirrorState = WrapperNetworkStartMirrorState.UNKNOWN,
        startReplayActivationGeneration = null,
        startStopGeneration = null,
        startLifecycleGeneration = null,
      ),
    )
    assertEquals(1, h.capturedEvents.size)
  }

  @Test
  fun `reset or optOut lifecycle change drops stale records`() {
    val h = Harness()
    h.tracker.recordSetup()
    h.tracker.recordReset()

    assertFalse(
      h.tracker.validateAndCaptureWrapperRecord(
        requestItem = sampleItem(),
        timestampMs = 1760000000000L,
        sessionId = "session-1",
        startMirrorState = WrapperNetworkStartMirrorState.ACTIVE,
        startReplayActivationGeneration = 1,
        startStopGeneration = 0,
        startLifecycleGeneration = 1,
      ),
    )
    assertTrue(h.capturedEvents.isEmpty())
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
}
