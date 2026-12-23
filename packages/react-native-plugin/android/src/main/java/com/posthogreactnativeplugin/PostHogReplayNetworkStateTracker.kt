package com.posthogreactnativeplugin

import com.posthog.internal.replay.RREvent
import com.posthog.internal.replay.RRPluginEvent

internal data class ReplayNetworkCaptureState(
  val replayActive: Boolean,
  val explicitlyStopped: Boolean,
  val replayActivationGeneration: Int,
  val stopGeneration: Int,
  val lifecycleGeneration: Int,
  val remoteNetworkTimingEnabled: Boolean,
  val remoteRecordHeaders: Boolean,
  val remoteRecordBody: Boolean,
) {
  fun toMap(): Map<String, Any> =
    mapOf(
      "replayActive" to replayActive,
      "explicitlyStopped" to explicitlyStopped,
      "replayActivationGeneration" to replayActivationGeneration,
      "stopGeneration" to stopGeneration,
      "lifecycleGeneration" to lifecycleGeneration,
      "remoteNetworkTimingEnabled" to remoteNetworkTimingEnabled,
      "remoteRecordHeaders" to remoteRecordHeaders,
      "remoteRecordBody" to remoteRecordBody,
    )
}

internal enum class WrapperNetworkStartMirrorState(val wireValue: String) {
  UNKNOWN("unknown"),
  KNOWN_INACTIVE("known-inactive"),
  ACTIVE("active"),
  ;

  companion object {
    fun fromWire(value: String?): WrapperNetworkStartMirrorState =
      when (value) {
        ACTIVE.wireValue -> ACTIVE
        KNOWN_INACTIVE.wireValue -> KNOWN_INACTIVE
        else -> UNKNOWN
      }
  }
}

/**
 * Tracks native session replay network capture state and generation counters on Android,
 * matching iOS's `PostHogReplayNetworkLifecycle` wrapper contract for `sdk-specs#338`.
 */
internal class PostHogReplayNetworkStateTracker(
  private val isSetUp: () -> Boolean,
  private val isOptOut: () -> Boolean,
  private val isSessionReplayActive: () -> Boolean,
  private val getActiveSessionId: () -> String?,
  private val isRemoteNetworkTimingEnabled: () -> Boolean,
  private val isRemoteRecordHeadersEnabled: () -> Boolean,
  private val isRemoteRecordBodyEnabled: () -> Boolean,
  private val captureReplayEvents: (List<RREvent>) -> Boolean,
  private val emitStateChange: (ReplayNetworkCaptureState) -> Unit,
) {
  private val lock = Any()
  private var wasReplayActive = false
  private var explicitlyStopped = false
  private var replayActivationGeneration = 0
  private var stopGeneration = 0
  private var lifecycleGeneration = 0
  private var lastEmittedState: ReplayNetworkCaptureState? = null
  private var stateSequence = 0L
  private var lastDeliveredSequence = 0L

  fun recordSetup(): ReplayNetworkCaptureState {
    val currentlyActive = computeReplayActive()
    val flags = readRemoteFlags()
    return commitTransition {
      wasReplayActive = currentlyActive
      explicitlyStopped = false
      replayActivationGeneration = if (currentlyActive) 1 else 0
      stopGeneration = 0
      lifecycleGeneration += 1
      makeStateLocked(flags)
    }
  }

  fun recordExplicitStart(): ReplayNetworkCaptureState {
    val currentlyActive = computeReplayActive()
    val flags = readRemoteFlags()
    return commitTransition {
      explicitlyStopped = false
      if (!wasReplayActive && currentlyActive) {
        wasReplayActive = true
        replayActivationGeneration += 1
      }
      makeStateLocked(flags)
    }
  }

  fun recordExplicitStop(): ReplayNetworkCaptureState {
    val flags = readRemoteFlags()
    return commitTransition {
      explicitlyStopped = true
      wasReplayActive = false
      stopGeneration += 1
      makeStateLocked(flags)
    }
  }

  fun recordReset(): ReplayNetworkCaptureState {
    val currentlyActive = computeReplayActive()
    val flags = readRemoteFlags()
    return commitTransition {
      lifecycleGeneration += 1
      if (wasReplayActive) {
        wasReplayActive = false
        stopGeneration += 1
      }
      if (currentlyActive) {
        wasReplayActive = true
        explicitlyStopped = false
        replayActivationGeneration += 1
      }
      makeStateLocked(flags)
    }
  }

  fun recordOptOut(): ReplayNetworkCaptureState {
    val flags = readRemoteFlags()
    return commitTransition {
      lifecycleGeneration += 1
      if (wasReplayActive) {
        wasReplayActive = false
        stopGeneration += 1
      }
      makeStateLocked(flags)
    }
  }

  fun recordOptIn(): ReplayNetworkCaptureState {
    val currentlyActive = computeReplayActive()
    val flags = readRemoteFlags()
    return commitTransition {
      lifecycleGeneration += 1
      if (!wasReplayActive && currentlyActive) {
        wasReplayActive = true
        explicitlyStopped = false
        replayActivationGeneration += 1
      } else if (wasReplayActive && !currentlyActive) {
        wasReplayActive = false
        stopGeneration += 1
      }
      makeStateLocked(flags)
    }
  }

  fun reconcile(): ReplayNetworkCaptureState {
    val currentlyActive = computeReplayActive()
    val flags = readRemoteFlags()
    return commitTransition {
      if (!wasReplayActive && currentlyActive) {
        wasReplayActive = true
        explicitlyStopped = false
        replayActivationGeneration += 1
      } else if (wasReplayActive && !currentlyActive) {
        wasReplayActive = false
        stopGeneration += 1
      }
      makeStateLocked(flags)
    }
  }

  fun validateAndCaptureWrapperRecord(
    requestItem: Map<String, Any>,
    timestampMs: Long,
    sessionId: String?,
    startMirrorState: WrapperNetworkStartMirrorState,
    startReplayActivationGeneration: Int?,
    startStopGeneration: Int?,
    startLifecycleGeneration: Int?,
  ): Boolean {
    val state = reconcile()
    if (!isSetUp() || isOptOut() || !state.replayActive || !state.remoteNetworkTimingEnabled || state.explicitlyStopped) {
      return false
    }
    if (startLifecycleGeneration != null && startLifecycleGeneration != state.lifecycleGeneration) {
      return false
    }
    val currentSessionId = getActiveSessionId()
    val targetSessionId = sessionId?.takeIf { it.isNotEmpty() } ?: currentSessionId
    if (targetSessionId.isNullOrEmpty() || currentSessionId != targetSessionId) {
      return false
    }

    val filteredItem =
      filterWrapperRequestItem(
        requestItem = requestItem,
        startMirrorState = startMirrorState,
        startReplayActivationGeneration = startReplayActivationGeneration,
        startStopGeneration = startStopGeneration,
        currentState = state,
      ) ?: return false

    val payload = mapOf<String, Any>("requests" to listOf(filteredItem))
    val event = RRPluginEvent("rrweb/network@1", payload, timestampMs)
    return captureReplayEvents(listOf(event))
  }

  private fun filterWrapperRequestItem(
    requestItem: Map<String, Any>,
    startMirrorState: WrapperNetworkStartMirrorState,
    startReplayActivationGeneration: Int?,
    startStopGeneration: Int?,
    currentState: ReplayNetworkCaptureState,
  ): Map<String, Any>? {
    val mutable = LinkedHashMap<String, Any>(requestItem)
    when (startMirrorState) {
      WrapperNetworkStartMirrorState.ACTIVE -> {
        if (
          startReplayActivationGeneration == null ||
          startStopGeneration == null ||
          startReplayActivationGeneration != currentState.replayActivationGeneration ||
          startStopGeneration != currentState.stopGeneration
        ) {
          return null
        }
        if (!currentState.remoteRecordHeaders) {
          mutable.remove("requestHeaders")
          mutable.remove("responseHeaders")
        }
        if (!currentState.remoteRecordBody) {
          mutable.remove("requestBody")
          mutable.remove("responseBody")
        }
      }
      WrapperNetworkStartMirrorState.KNOWN_INACTIVE -> {
        if (startStopGeneration != null) {
          if (startStopGeneration != currentState.stopGeneration) {
            return null
          }
        } else if (currentState.stopGeneration > 0) {
          return null
        }
        stripPayloadKeys(mutable)
      }
      WrapperNetworkStartMirrorState.UNKNOWN -> {
        if (currentState.stopGeneration != 0) {
          return null
        }
        stripPayloadKeys(mutable)
      }
    }
    return mutable
  }

  private fun stripPayloadKeys(item: MutableMap<String, Any>) {
    item.remove("requestHeaders")
    item.remove("responseHeaders")
    item.remove("requestBody")
    item.remove("responseBody")
  }

  private data class RemoteFlags(
    val timing: Boolean,
    val headers: Boolean,
    val body: Boolean,
  )

  private fun computeReplayActive(): Boolean = isSetUp() && !isOptOut() && isSessionReplayActive()

  private fun readRemoteFlags(): RemoteFlags {
    if (!isSetUp()) {
      return RemoteFlags(timing = false, headers = false, body = false)
    }
    return RemoteFlags(
      timing = isRemoteNetworkTimingEnabled(),
      headers = isRemoteRecordHeadersEnabled(),
      body = isRemoteRecordBodyEnabled(),
    )
  }

  private fun makeStateLocked(flags: RemoteFlags): ReplayNetworkCaptureState =
    ReplayNetworkCaptureState(
      replayActive = wasReplayActive,
      explicitlyStopped = explicitlyStopped,
      replayActivationGeneration = replayActivationGeneration,
      stopGeneration = stopGeneration,
      lifecycleGeneration = lifecycleGeneration,
      remoteNetworkTimingEnabled = flags.timing,
      remoteRecordHeaders = flags.headers,
      remoteRecordBody = flags.body,
    )

  private fun commitTransition(update: () -> ReplayNetworkCaptureState): ReplayNetworkCaptureState {
    var stateToEmit: ReplayNetworkCaptureState? = null
    var seq = 0L
    val state =
      synchronized(lock) {
        val next = update()
        if (next != lastEmittedState) {
          lastEmittedState = next
          stateSequence += 1
          stateToEmit = next
          seq = stateSequence
        }
        next
      }
    val pending = stateToEmit
    if (pending != null) {
      val shouldDeliver =
        synchronized(lock) {
          if (seq > lastDeliveredSequence) {
            lastDeliveredSequence = seq
            true
          } else {
            false
          }
        }
      if (shouldDeliver) {
        emitStateChange(pending)
      }
    }
    return state
  }
}
