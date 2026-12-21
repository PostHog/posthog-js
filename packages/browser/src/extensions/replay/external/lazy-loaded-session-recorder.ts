import type { recordOptions, rrwebRecord as rrwebRecordType } from '@posthog/browser-common/replay/rrweb'
import { RECORDING_REMOTE_CONFIG_TTL_MS } from '../../../constants'
export { RECORDING_REMOTE_CONFIG_TTL_MS } from '../../../constants'
import type { SnapshotCost } from '@posthog/rrweb-record'
import {
    type customEvent,
    EventType,
    eventWithTime,
    IncrementalSource,
    type listenerHandler,
    RecordPlugin,
} from '@posthog/browser-common/replay/rrweb-types'
import { buildNetworkRequestOptions } from '@posthog/browser-common/replay/network-config'
import {
    ACTIVE,
    BUFFERING,
    DISABLED,
    EventTriggerMatching,
    LinkedFlagMatching,
    PAUSED,
    SAMPLED,
    SessionRecordingStatus,
    TriggerType,
    URLTriggerMatching,
} from '@posthog/browser-common/replay/trigger-matching'
import {
    estimateSize,
    INCREMENTAL_SNAPSHOT_EVENT_TYPE,
    type SnapshotBuffer,
    splitBuffer,
    truncateLargeConsoleLogs,
    UNSTRINGIFIABLE_EVENT_SIZE,
} from '@posthog/browser-common/replay/sessionrecording-utils'
export { SEVEN_MEGABYTES, splitBuffer } from '@posthog/browser-common/replay/sessionrecording-utils'
import { getReplayPendingBufferKey } from '@posthog/browser-common/replay/replay-constants'
import { strFromU8 } from 'fflate'
import {
    buildCompressedFullSnapshotEvent,
    buildCompressedIncrementalEvent,
    capUncompressedEventDepth,
    COMPRESSED_MAX_DEPTH,
    compressedResult,
    compressEventSync,
    serializeForCompression,
    shouldCompressEvent,
    type CompressedEventResult,
    type compressedEventWithTime,
} from '@posthog/browser-common/replay/event-compression'
export type {
    compressedEvent,
    compressedEventWithTime,
    compressedFullSnapshotEvent,
    compressedIncrementalSnapshotEvent,
    compressedIncrementalStyleSnapshotEvent,
} from '@posthog/browser-common/replay/event-compression'
import { window, document } from '@posthog/browser-common/utils/globals'
import { assignableWindow, LazyLoadedSessionRecordingInterface } from '../../../utils/globals'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { MutationThrottler } from '@posthog/browser-common/replay/mutation-throttler'
import { createLogger } from '@posthog/browser-common/utils/logger'
import {
    clampToRange,
    gzipCompress,
    isArray,
    isBoolean,
    isFunction,
    isGzipSupported,
    isNull,
    isNullish,
    isNativeAsyncGzipError,
    isNumber,
    isObject,
    isUndefined,
    stripUrlHash,
} from '@posthog/core'
import {
    SESSION_RECORDING_FIRST_FULL_SNAPSHOT_TIMESTAMP,
    SESSION_RECORDING_IS_SAMPLED,
    SESSION_RECORDING_SAMPLE_RATE,
    SESSION_RECORDING_OVERRIDE_SAMPLING,
    SESSION_RECORDING_OVERRIDE_LINKED_FLAG,
    SESSION_RECORDING_OVERRIDE_EVENT_TRIGGER,
    SESSION_RECORDING_OVERRIDE_URL_TRIGGER,
    SESSION_RECORDING_PAST_MINIMUM_DURATION,
    SESSION_RECORDING_REMOTE_CONFIG,
    SESSION_RECORDING_START_REASON,
    SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS,
    SDK_DEBUG_REPLAY_RRWEB_ATTACHED,
    SDK_DEBUG_REPLAY_RRWEB_START_ATTEMPTED,
    SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION,
    SESSION_RECORDING_EVENT_TRIGGER_ACTIVATED_SESSION,
    USER_ACTIVITY_EVENT_TAG,
    USER_STATE,
    USER_STATE_IDENTIFIED,
} from '../../../constants'
import { sessionStore } from '../../../storage'
import { PostHog } from '../../../posthog-core'
import {
    NetworkRecordOptions,
    PerformanceCaptureConfig,
    PostHogConfig,
    Properties,
    SessionIdChangedCallback,
    SessionRecordingOptions,
    SessionRecordingSamplingConfig,
    SessionRecordingPersistedConfig,
    SessionStartReason,
} from '../../../types'
import { isLocalhost, maskQueryParams } from '@posthog/browser-common/utils/request-utils'
import Config from '../../../config'
import { FlushedSizeTracker } from './flushed-size-tracker'
import {
    RecordingStrategy,
    V1RecordingStrategy,
    V2TriggerGroupStrategy,
    RecordingStrategyContext,
    decodeSamplingDecision,
} from '@posthog/browser-common/replay/recording-strategies'
import { MASKED, PERSONAL_DATA_URL_PARAMS } from '@posthog/browser-common/utils/event-utils'
import { JSON_LD_EVENT_TAG, startJsonLdCapture } from './json-ld'

const BASE_ENDPOINT = '/s/'
const DEFAULT_CANVAS_QUALITY = 0.4
const DEFAULT_CANVAS_FPS = 4
const MAX_CANVAS_FPS = 12
const MAX_CANVAS_QUALITY = 1

// lower bound for session_recording.canvasCapture.resolutionScale, so a misconfiguration can't
// capture at a degenerate resolution.
const MIN_CANVAS_SCALE = 0.1
const TWO_SECONDS = 2000
const ONE_KB = 1024

const ONE_MINUTE = 1000 * 60
const FIVE_MINUTES = ONE_MINUTE * 5
const ONE_HOUR = ONE_MINUTE * 60
const MIN_TRIGGER_PENDING_BUFFER_INTERVAL_MILLIS = 1000
const MAX_TRIGGER_PENDING_BUFFER_INTERVAL_MILLIS = ONE_HOUR

// A full snapshot runs as one uninterruptible task, so anything at this scale is a
// visible freeze - no rendering, scrolling, or cursor movement - and worth a warning.
const SLOW_FULL_SNAPSHOT_THRESHOLD_MS = 500

// why a flush is held. `status` still reads "active" for a held epoch, so the reason is
// reported on captured events and logged, or a held recording looks like a shipping one.
type FlushHoldReason = 'no_interaction_since_recording_started' | 'no_interaction_since_session_rotated'

type FlushHoldState =
    | { status: 'open' }
    | {
          status: 'held'
          reason: FlushHoldReason
          // fresh-start holds ship on a clean unload (passive visits are captured, matching
          // pre-hold behavior); rotation-born holds don't — that unload ship was the incident
          shipsOnUnload: boolean
          // set when a held buffer hit the size cap and stopped collecting to bound memory; a
          // release ships what was held and takes a fresh full snapshot to resume playable
          overflowed: boolean
      }
    | {
          // a deferred stop clears the reported hold reason right away, but the drain or a restart
          // that overtakes it still has to carry the held epoch with its metadata, even after an
          // override released it while stopping
          status: 'draining_held'
          reason: FlushHoldReason
          shipsOnUnload: boolean
          overflowed: boolean
          releasedWhileDraining: boolean
      }
    | {
          // synchronous teardown/drain guard: suppresses flushes without reporting a hold reason
          // or making the buffer carryable across stop/start
          status: 'suppressing'
      }

// the session_recording options that decide what is masked, blocked or redacted while recording
const MASKING_CONFIG_KEYS = [
    'blockClass',
    'blockSelector',
    'ignoreClass',
    'maskTextClass',
    'maskTextSelector',
    'maskTextFn',
    'maskAllInputs',
    'maskInputOptions',
    'maskInputFn',
    'selectMaskingFn',
    'maskAllElementAttributes',
    'maskAttributeFn',
    'maskCapturedNetworkRequestFn',
    'maskNetworkRequestFn',
    'recordHeaders',
    'recordBody',
    'captureCanvas',
] as const

type HeldDataContext = { masking: unknown[]; identifiedDistinctId: string | undefined }

/**
 * Extracts the network_timing value from a capturePerformance config.
 * Returns `true`/`false` if explicitly set, or `undefined` if not specified.
 */
function networkTimingFromConfig(config: boolean | PerformanceCaptureConfig | undefined): boolean | undefined {
    return isObject(config) ? config.network_timing : config
}

export const RECORDING_IDLE_THRESHOLD_MS = FIVE_MINUTES
export const RECORDING_MAX_EVENT_SIZE = ONE_KB * ONE_KB * 0.9 // ~1mb (with some wiggle room)
const RRWEB_NOT_RECORDING_ERROR = /^please (take full snapshot|add custom event) after start recording$/

export const RECORDING_BUFFER_TIMEOUT = 2000 // 2 seconds
export const SESSION_RECORDING_BATCH_KEY = 'recordings'
// snapshots a timing gate still held when the page unloaded are parked under this key for the
// next page in the same tab. sessionStorage dies with the tab, so a visit that really ended
// there still honours the gate that held them
export { PENDING_BUFFER_STORAGE_SUFFIX } from '@posthog/browser-common/replay/replay-constants'

const LOGGER_PREFIX = '[SessionRecording]'
const logger = createLogger(LOGGER_PREFIX)

interface QueuedRRWebEvent {
    rrwebMethod: () => void
    attempt: number
    // the timestamp this was first put into this queue
    enqueuedAt: number
}

interface QueuedCompressionEvent {
    event: eventWithTime
    compressionEnabled: boolean
    targetSessionId: string
    targetWindowId: string
    generation: number
    processed: boolean
    counted: boolean
}

interface SessionIdlePayload {
    eventTimestamp: number
    lastActivityTimestamp: number
    threshold: number
    bufferLength: number
    bufferSize: number
    // the session that went idle. The marker is restamped to lastActivityTimestamp + threshold,
    // so routing it by the recorder's live session id backdates a rotation-born session by the
    // whole idle gap when a rotation lands between emit and capture (see onRRwebEmit)
    sessionId?: string
    windowId?: string
}

export type { SnapshotBuffer }

// rrweb emits these in batches of earlier samples, each with its own time offset
const BATCHED_POSITION_SOURCES: IncrementalSource[] = [
    IncrementalSource.MouseMove,
    IncrementalSource.TouchMove,
    IncrementalSource.Drag,
]

// the network plugin's name, kept here because not every bundle with the recorder includes that module
const NETWORK_PLUGIN_NAME = 'rrweb/network@1'

const ACTIVE_SOURCES: IncrementalSource[] = [
    IncrementalSource.MouseMove,
    IncrementalSource.MouseInteraction,
    IncrementalSource.Scroll,
    IncrementalSource.ViewportResize,
    IncrementalSource.Input,
    IncrementalSource.TouchMove,
    IncrementalSource.MediaInteraction,
    IncrementalSource.Drag,
]

const newQueuedEvent = (rrwebMethod: () => void): QueuedRRWebEvent => ({
    rrwebMethod,
    enqueuedAt: Date.now(),
    attempt: 1,
})

function getRRWeb() {
    return assignableWindow?.__PosthogExtensions__?.rrweb
}

function getRRWebRecord(): rrwebRecordType | undefined {
    return getRRWeb()?.record
}

// rrweb keeps its emit target, node mirror, and its addCustomEvent and takeFullSnapshot entry points in
// module state, so every PostHog instance on the page drives the same recorder. A second concurrent
// record() would take over the first recorder's observers, which apply the first instance's masking,
// so only one instance may record at a time: an instance that starts first has the current owner stop
// its recorder. The owner is kept on the shared rrweb object, not in this module, because that object
// is what the instances look up; the recorder entrypoints carry the owner over when a second load of
// the bundle replaces the object.
function rrwebOwnedByOther(recorder: object): boolean {
    const owner = getRRWeb()?.recorderOwner
    return !isNullish(owner) && owner !== recorder
}

async function gzipToStringAsync(data: unknown): Promise<string> {
    const serializedData = serializeForCompression(data)
    const compressed = await gzipCompress(serializedData, Config.DEBUG, { rethrow: true })
    return strFromU8(new Uint8Array(await compressed!.arrayBuffer()), true)
}

let _gzippedEmptyArray: string | undefined
let _gzippedEmptyArrayPromise: Promise<string> | undefined
const _isNativeAsyncSessionRecordingGzipSupported = typeof globalThis !== 'undefined' && isGzipSupported()
let _nativeAsyncSessionRecordingGzipDisabled = false

async function gzipFieldAsync(data: unknown): Promise<string> {
    if (isArray(data) && data.length === 0) {
        if (_gzippedEmptyArray) {
            return _gzippedEmptyArray
        }
        _gzippedEmptyArrayPromise =
            _gzippedEmptyArrayPromise ??
            gzipToStringAsync([])
                .then((compressed) => {
                    _gzippedEmptyArray = compressed
                    return compressed
                })
                .catch((error) => {
                    _gzippedEmptyArray = undefined
                    _gzippedEmptyArrayPromise = undefined
                    throw error
                })
        return _gzippedEmptyArrayPromise
    }
    return gzipToStringAsync(data)
}

function shouldUseNativeAsyncSessionRecordingGzip(event: eventWithTime): boolean {
    return (
        _isNativeAsyncSessionRecordingGzipSupported &&
        !_nativeAsyncSessionRecordingGzipDisabled &&
        shouldCompressEvent(event)
    )
}

async function compressEventAsync(event: eventWithTime): Promise<CompressedEventResult> {
    try {
        if (event.type === EventType.FullSnapshot) {
            return compressedResult(buildCompressedFullSnapshotEvent(event, await gzipToStringAsync(event.data)))
        }
        if (event.type === EventType.IncrementalSnapshot && event.data.source === IncrementalSource.Mutation) {
            const [texts, attributes, removes, adds] = await Promise.all([
                gzipFieldAsync(event.data.texts),
                gzipFieldAsync(event.data.attributes),
                gzipFieldAsync(event.data.removes),
                gzipFieldAsync(event.data.adds),
            ])
            return compressedResult(buildCompressedIncrementalEvent(event, { texts, attributes, removes, adds }))
        }
        if (event.type === EventType.IncrementalSnapshot && event.data.source === IncrementalSource.StyleSheetRule) {
            const [adds, removes] = await Promise.all([
                event.data.adds ? gzipToStringAsync(event.data.adds) : undefined,
                event.data.removes ? gzipToStringAsync(event.data.removes) : undefined,
            ])
            return compressedResult(buildCompressedIncrementalEvent(event, { adds, removes }))
        }
    } catch (e) {
        if (isNativeAsyncGzipError(e)) {
            _nativeAsyncSessionRecordingGzipDisabled = true
        }
        logger.warn('could not compress event asynchronously - trying synchronous compression', e)
        return compressEventSync(event)
    }
    return { event, size: estimateSize(event) }
}

function isCustomEvent(e: eventWithTime, tag: string): e is eventWithTime & customEvent {
    return e.type === EventType.Custom && e.data.tag === tag
}

function isSessionIdleEvent(e: eventWithTime): e is eventWithTime & customEvent {
    return isCustomEvent(e, 'sessionIdle')
}

function getSessionIdlePayload(e: eventWithTime): SessionIdlePayload | null {
    return isSessionIdleEvent(e) ? (e.data.payload as SessionIdlePayload) : null
}

type SessionEndingPayload = {
    lastActivityTimestamp?: number
    currentSessionId?: string
    currentWindowId?: string
}

function isSessionEndingEvent(e: eventWithTime): e is eventWithTime & customEvent {
    return isCustomEvent(e, '$session_ending')
}

function getSessionEndingPayload(e: eventWithTime): SessionEndingPayload | null {
    return isSessionEndingEvent(e) ? (e.data.payload as SessionEndingPayload) : null
}

type SessionStartingPayload = {
    lastActivityTimestamp?: number
    nextSessionId?: string
    nextWindowId?: string
}

function isSessionStartingEvent(e: eventWithTime): e is eventWithTime & customEvent {
    return isCustomEvent(e, '$session_starting')
}

function getSessionStartingPayload(e: eventWithTime): SessionStartingPayload | null {
    return isSessionStartingEvent(e) ? (e.data.payload as SessionStartingPayload) : null
}

function isAllowedWhenIdle(e: eventWithTime): boolean {
    return isSessionIdleEvent(e) || isSessionEndingEvent(e) || isSessionStartingEvent(e)
}

// dropping these desyncs the player's mirror, styles, or viewport in ways only a
// fresh full snapshot repairs; canvas is excluded because a snapshot cannot restore it
function isMirrorDesyncingWhenDropped(e: eventWithTime): boolean {
    if (e.type === EventType.FullSnapshot || e.type === EventType.Meta) {
        return true
    }
    return e.type === EventType.IncrementalSnapshot && e.data.source !== IncrementalSource.CanvasMutation
}

/** When we put the recording into a paused state, we add a custom event.
 *  However, in the paused state, events are dropped and never make it to the buffer,
 *  so we need to manually let this one through */
function isRecordingPausedEvent(e: eventWithTime) {
    return e.type === EventType.Custom && e.data.tag === 'recording paused'
}

export class LazyLoadedSessionRecording implements LazyLoadedSessionRecordingInterface {
    readonly supportsSelectMasking = true
    private _selectMaskingFn: SessionRecordingOptions['selectMaskingFn']
    private _endpoint: string = BASE_ENDPOINT
    private _mutationThrottler?: MutationThrottler
    /**
     * Util to help developers working on this feature manually override
     */
    private _forceAllowLocalhostNetworkCapture = false
    private _stopRrweb: listenerHandler | undefined = undefined
    private _styleRuleSourceHandoff: { cancelled: boolean; cancel: () => void } | undefined = undefined
    private _jsonLdCapture: ReturnType<typeof startJsonLdCapture> | undefined
    private _jsonLdCaptureReady = false
    private _lastActivityTimestamp: number = Date.now()
    private _sessionStartTimestamp: number
    private _isActivatingTrigger: boolean = false
    /**
     * if pageview capture is disabled,
     * then we can manually track href changes
     */
    private _lastHref?: string
    /**
     * and a queue - that contains rrweb events that we want to send to rrweb, but rrweb wasn't able to accept them yet
     */
    private _queuedRRWebEvents: QueuedRRWebEvent[] = []
    private _isIdle: boolean | 'unknown' = 'unknown'
    private _activityMarkPayloads = new WeakSet<object>()
    // events rrweb observed while confirmed idle are dropped, not buffered, so the
    // player's mirror no longer matches the live DOM; when > 0 only a fresh full
    // snapshot stops later incrementals referencing state the player never saw.
    // Cleared only when a full snapshot actually passes the idle gate, so a failed
    // wake heal retries on the next wake instead of losing the signal
    private _eventsDroppedWhileIdle = 0
    private _throttledMutationsDropped = 0
    private _oversizedMutationsDropped = 0
    private _oversizedMutationBytesDropped = 0
    // events dropped because their JSON is longer than the engine's maximum string length. The
    // page keeps running and the recording loses them silently, so the count has to ship
    private _unstringifiableEventsDropped = 0
    // State machine for flush holds: replaces separate boolean/reason/overflow/pending-stop flags
    // so invalid combinations (e.g. overflowed while open, or stale reason while draining) are
    // unrepresentable.
    private _flushHold: FlushHoldState = { status: 'open' }
    private _lastLoggedFlushHold: string | undefined
    // Sticky for the document lifetime: background tabs that are never foregrounded should
    // not release a fresh-start hold just because they unload.
    private _documentWasEverVisible: boolean
    // A held epoch that stop() would otherwise discard. Apps that stop and restart recording within
    // one session (auth refetches, flag flips) would lose everything before the restart; the next
    // start() adopts it only for the same session and window, so it still ships only on a release.
    private _heldBufferCarriedAcrossStop:
        | {
              buffer: SnapshotBuffer
              overflowed: boolean
              reason: FlushHoldReason
              shipsOnUnload: boolean
              context: HeldDataContext
          }
        | undefined
    // rrweb fixes masking when it starts, so this is taken when the epoch starts
    private _heldDataContextAtStart: HeldDataContext | undefined
    // set by an opt-out or a switch between identified users; cleared only when a new epoch starts,
    // so it also covers a deferred stop that finishes after consent or identity changes again
    private _discardHeldBufferOnStop = false
    // a release while the recorder is stopped (e.g. an override during startSessionRecording's
    // restart) must survive the next start(), whose fresh-start hold would otherwise swallow it
    private _suppressNextFreshStartHold = false
    private _rrwebError = false
    private _rrwebStartAttempted = false
    // rrweb call failures per session: a recorder whose module-level recording flag was cleared keeps emitting
    // incremental events while every full snapshot and custom event throws, which is otherwise invisible
    private _rrwebMethodFailures = 0
    private _lastRrwebMethodError: string | undefined = undefined
    private _rrwebRecordingAtLastFailure: boolean | undefined = undefined
    private _rrwebLiveRecorders = 0
    private _optedOutWhileRecording = false
    // the stored time of the last opt-out that this recorder has taken into account
    private _handledOptOutAt: number | undefined
    private readonly _createdAt = Date.now()
    private _resumedAfterOptOutAt: number | undefined = undefined
    private _hasWarnedRrwebOwnedByOther = false
    private _rrwebStopInProgress: listenerHandler | undefined = undefined
    private _nextSessionIdListener: (() => void) | undefined = undefined
    // set while rrweb's record() runs, because it emits Meta and FullSnapshot before it returns its stop handle
    private _rrwebStartInProgress: { stopRequested: boolean; startRequested: boolean } | undefined = undefined
    private _lastRrwebRestartAt: number | undefined = undefined
    private _rrwebRestarts = 0
    private _rrwebRestartCheckPending = false
    // rrweb emits Meta only once it has initialised, which after a deferred start is past the page's own
    // DOMContentLoaded listeners (e.g. ones adding masking classes). A recorder that never initialised,
    // or never records in this frame, can't be healed by a restart.
    private _rrwebEmittedMeta = false
    // the heal restart keeps the remote config trusted, so the replacement keeps the project's masking
    private _isRestartingRrweb = false
    // the cost object most recently read from rrweb; each snapshot produces a fresh
    // object, so identity comparison dedupes the sync and microtask reads
    private _lastSeenSnapshotCost: SnapshotCost | undefined
    // only log a snapshot cost tracking error once per recorder instance
    private _snapshotCostErrorLogged = false
    // only warn once per recorder instance that client-side masking is shadowing the project setting
    private _hasWarnedClientMaskingOverride = false
    // only warn once per recorder instance that maskAttributeFn is ignored
    private _hasWarnedExclusiveAttributeMasking = false
    private _maskRegionsFnFailed = false
    // only log once per recorder instance so a repeatedly-throwing callback doesn't flood the console
    private _hasLoggedRecorderCallbackError = false
    private _hasLoggedSelectMaskingError = false

    private _linkedFlagMatching: LinkedFlagMatching
    private _urlTriggerMatching: URLTriggerMatching
    private _eventTriggerMatching: EventTriggerMatching
    // Strategy pattern: V1 vs V2 trigger logic
    private _strategy: RecordingStrategy | undefined
    private _fullSnapshotTimer?: ReturnType<typeof setInterval>
    // the session a FullSnapshot was last captured for, read by _ensureFullSnapshotForSession and by
    // the marker-only flush guard. Capture-time, not ship-time: a buffer cleared before it flushed leaves this set.
    private _lastFullSnapshotSessionId: string | undefined = undefined
    private _fullSnapshotHealAttemptedFor: string | undefined = undefined

    private _windowId: string
    private _sessionId: string
    get sessionId(): string {
        return this._sessionId
    }

    private _flushBufferTimer?: any
    // we have a buffer - that contains PostHog snapshot events ready to be sent to the server
    private _buffer: SnapshotBuffer
    private readonly _pendingBufferStorageKey: string
    // a parked buffer is read once per recorder, so a re-entrant start() cannot replay it twice
    private _pendingBufferRestored = false
    // beforeunload and pagehide both drive an unload flush, so the size last written tells the
    // second one whether anything was added since, rather than re-serialising the same buffer
    private _lastParkedBufferSize: number | undefined
    private _compressionQueue?: Promise<void>
    private _pendingCompressionEvents: QueuedCompressionEvent[] = []
    private _queuedCompressionEvents: number = 0
    private _compressionQueueGeneration: number = 0
    // bumped by stop() and discard() so a start() whose setup runs host code that stops recording bails out
    private _stopGeneration = 0
    private _isStoppingAfterCompression: boolean = false

    private _removePageViewCaptureHook: (() => void) | undefined = undefined

    private _removeEventTriggerCaptureHook: (() => void) | undefined = undefined

    private _flushedSizeTracker: FlushedSizeTracker

    private get _sessionManager() {
        if (!this._instance.sessionManager) {
            throw new Error(LOGGER_PREFIX + ' must be started with a valid sessionManager.')
        }

        return this._instance.sessionManager
    }

    private get _sessionIdleThresholdMilliseconds(): number {
        return this._instance.config.session_recording.session_idle_threshold_ms || RECORDING_IDLE_THRESHOLD_MS
    }

    private get _isSampled(): boolean | null {
        const currentValue = this._instance.get_property(SESSION_RECORDING_IS_SAMPLED)
        // anything but this session's own tagged decision decodes to null, forcing a fresh decision
        return decodeSamplingDecision(currentValue, this.sessionId)
    }

    private get _sampleRate(): number | null {
        const rate = this._remoteConfig?.sampleRate
        return isNumber(rate) ? rate : null
    }

    private get _minimumDuration(): number | null {
        return this._strategy?.getMinimumDuration(this.sessionId) ?? null
    }

    private _onSessionIdListener: (() => void) | undefined = undefined
    private _onSessionIdleResetForcedListener: (() => void) | undefined = undefined

    constructor(
        private readonly _instance: PostHog,
        documentWasEverVisible?: boolean
    ) {
        // An older core does not provide visibility history. Preserve its unload behavior
        // rather than treating a currently hidden document as one that was never visible.
        this._documentWasEverVisible = documentWasEverVisible ?? true
        // an opt-out from before this recorder existed is not about anything it records
        this._handledOptOutAt = this._storedOptOutAt()

        // we know there's a sessionManager, so don't need to start without a session id
        const { sessionId, windowId, sessionStartTimestamp } = this._sessionManager.checkAndGetSessionAndWindowId()
        this._sessionId = sessionId
        this._windowId = windowId
        this._sessionStartTimestamp = sessionStartTimestamp

        this._linkedFlagMatching = new LinkedFlagMatching(this._instance)
        this._urlTriggerMatching = new URLTriggerMatching(this._instance)
        this._eventTriggerMatching = new EventTriggerMatching(this._instance)

        this._buffer = this._clearBuffer()
        // A shared persistence_name also shares session/window IDs, but must not share replay
        // data across project tokens. Encode the pair without ambiguous separators and use a
        // distinct key shape: legacy parked buffers have no token and cannot be safely restored.
        this._pendingBufferStorageKey = getReplayPendingBufferKey(this._instance.config)

        if (this._sessionIdleThresholdMilliseconds >= this._sessionManager.sessionTimeoutMs) {
            logger.warn(
                `session_idle_threshold_ms (${this._sessionIdleThresholdMilliseconds}) is greater than the session timeout (${this._sessionManager.sessionTimeoutMs}). Session will never be detected as idle`
            )
        }

        this._flushedSizeTracker = new FlushedSizeTracker(this._instance)
    }

    setDocumentWasEverVisible(documentWasEverVisible: boolean): void {
        if (documentWasEverVisible) {
            this._documentWasEverVisible = true
        }
    }

    private get _masking():
        | Pick<
              SessionRecordingOptions,
              'maskAllInputs' | 'maskTextSelector' | 'blockSelector' | 'maskAllElementAttributes'
          >
        | undefined {
        const masking_server_side = this._remoteConfig?.masking
        const masking_client_side = {
            maskAllInputs: this._instance.config.session_recording?.maskAllInputs,
            maskTextSelector: this._instance.config.session_recording?.maskTextSelector,
            blockSelector: this._instance.config.session_recording?.blockSelector,
            maskAllElementAttributes: this._instance.config.session_recording?.maskAllElementAttributes,
        }

        const maskAllInputs = masking_client_side?.maskAllInputs ?? masking_server_side?.maskAllInputs
        const maskTextSelector = masking_client_side?.maskTextSelector ?? masking_server_side?.maskTextSelector
        const blockSelector = masking_client_side?.blockSelector ?? masking_server_side?.blockSelector
        const maskAllElementAttributes =
            masking_client_side?.maskAllElementAttributes ?? masking_server_side?.maskAllElementAttributes

        return !isUndefined(maskAllInputs) ||
            !isUndefined(maskTextSelector) ||
            !isUndefined(blockSelector) ||
            !isUndefined(maskAllElementAttributes)
            ? {
                  maskAllInputs: maskAllInputs ?? true,
                  maskTextSelector,
                  blockSelector,
                  maskAllElementAttributes,
              }
            : undefined
    }

    /**
     * Client-side masking config in `posthog.init` intentionally wins over the "Privacy and masking"
     * project setting (the remote config). That precedence is by-design, but silent: a developer who
     * sets e.g. `maskTextSelector: '*'` locally can be surprised that their dashboard setting has no
     * effect. Warn (once per recorder) when the two diverge so the override is self-explaining.
     */
    private _warnIfClientMaskingShadowsServer(): void {
        if (this._hasWarnedClientMaskingOverride) {
            return
        }

        const masking_server_side = this._remoteConfig?.masking
        if (isNullish(masking_server_side)) {
            return
        }

        const clientConfig = this._instance.config.session_recording
        const divergentFields = (
            ['maskAllInputs', 'maskTextSelector', 'blockSelector', 'maskAllElementAttributes'] as const
        ).filter((field) => {
            const clientValue = clientConfig?.[field]
            const serverValue = masking_server_side[field]
            // a client value that is set and disagrees with the project's value shadows it — an unset
            // server value counts as a divergence too, since the client is then masking something the
            // project setting did not ask for (e.g. maskTextSelector: '*' vs an unset project selector)
            return !isUndefined(clientValue) && clientValue !== serverValue
        })

        if (divergentFields.length === 0) {
            return
        }

        this._hasWarnedClientMaskingOverride = true
        logger.warn(
            'Session recording masking is configured both in `posthog.init` and in your project settings, and they differ. ' +
                'The `session_recording` options in `posthog.init` take precedence, so the project ("Privacy and masking") setting is ignored for: ' +
                divergentFields.join(', ') +
                '. Remove these masking options from `posthog.init` to use the project setting instead. ' +
                'See https://posthog.com/docs/session-replay/privacy',
            {
                client: {
                    maskAllInputs: clientConfig?.maskAllInputs,
                    maskTextSelector: clientConfig?.maskTextSelector,
                    blockSelector: clientConfig?.blockSelector,
                    maskAllElementAttributes: clientConfig?.maskAllElementAttributes,
                },
                project: masking_server_side,
            }
        )
    }

    // (0,1] fraction of the canvas display size to capture frames at, from
    // session_recording.canvasCapture.resolutionScale. clamped to [MIN_CANVAS_SCALE, 1]; defaults
    // to 1 (full resolution) so capture only drops below full resolution when explicitly
    // configured. replay upscales the frame back to its display size.
    private get _canvasResolutionScale(): number {
        return clampToRange(
            this._instance.config.session_recording.canvasCapture?.resolutionScale,
            MIN_CANVAS_SCALE,
            1,
            createLogger('canvas recording resolution scale'),
            1
        )
    }

    private get _canvasRecording(): { enabled: boolean; fps: number; quality: number } {
        const canvasRecording_client_side = this._instance.config.session_recording.captureCanvas
        const canvasRecording_server_side = this._remoteConfig?.canvasRecording

        const enabled: boolean =
            canvasRecording_client_side?.recordCanvas ?? canvasRecording_server_side?.enabled ?? false
        const fps: number =
            canvasRecording_client_side?.canvasFps ?? canvasRecording_server_side?.fps ?? DEFAULT_CANVAS_FPS
        let quality: string | number =
            canvasRecording_client_side?.canvasQuality ?? canvasRecording_server_side?.quality ?? DEFAULT_CANVAS_QUALITY
        if (typeof quality === 'string') {
            const parsed = parseFloat(quality)
            quality = isNaN(parsed) ? 0.4 : parsed
        }

        return {
            enabled,
            fps: clampToRange(fps, 0, MAX_CANVAS_FPS, createLogger('canvas recording fps'), DEFAULT_CANVAS_FPS),
            quality: clampToRange(
                quality,
                0,
                MAX_CANVAS_QUALITY,
                createLogger('canvas recording quality'),
                DEFAULT_CANVAS_QUALITY
            ),
        }
    }

    private get _isConsoleLogCaptureEnabled() {
        const enabled_server_side = !!this._remoteConfig?.consoleLogRecordingEnabled
        const enabled_client_side = this._instance.config.enable_recording_console_log
        return enabled_client_side ?? enabled_server_side
    }

    // network payload capture config has three parts
    // each can be configured server side or client side
    private get _networkPayloadCapture():
        | Pick<NetworkRecordOptions, 'recordHeaders' | 'recordBody' | 'recordPerformance'>
        | undefined {
        const networkPayloadCapture_server_side = this._remoteConfig?.networkPayloadCapture
        const networkPayloadCapture_client_side = {
            recordHeaders: this._instance.config.session_recording?.recordHeaders,
            recordBody: this._instance.config.session_recording?.recordBody,
        }
        // an explicit client `false` wins, as in buildNetworkRequestOptions. Otherwise a remote `true` still
        // installs the plugin, and its performance observer records request urls even with network timing off
        const headersEnabled =
            networkPayloadCapture_client_side.recordHeaders !== false &&
            (networkPayloadCapture_client_side.recordHeaders || networkPayloadCapture_server_side?.recordHeaders)
        const bodyEnabled =
            networkPayloadCapture_client_side.recordBody !== false &&
            (networkPayloadCapture_client_side.recordBody || networkPayloadCapture_server_side?.recordBody)
        const clientNetworkTiming = networkTimingFromConfig(this._instance.config.capture_performance)
        const serverNetworkTiming = networkTimingFromConfig(networkPayloadCapture_server_side?.capturePerformance)
        const networkTimingEnabled = !!(isBoolean(clientNetworkTiming) ? clientNetworkTiming : serverNetworkTiming)

        return headersEnabled || bodyEnabled || networkTimingEnabled
            ? { recordHeaders: headersEnabled, recordBody: bodyEnabled, recordPerformance: networkTimingEnabled }
            : undefined
    }

    private _gatherRRWebPlugins() {
        const plugins: RecordPlugin[] = []

        const recordConsolePlugin = assignableWindow.__PosthogExtensions__?.rrwebPlugins?.getRecordConsolePlugin
        if (recordConsolePlugin && this._isConsoleLogCaptureEnabled) {
            plugins.push(recordConsolePlugin())
        }

        const networkPlugin = assignableWindow.__PosthogExtensions__?.rrwebPlugins?.getRecordNetworkPlugin
        if (!!this._networkPayloadCapture && isFunction(networkPlugin)) {
            const canRecordNetwork = !isLocalhost() || this._forceAllowLocalhostNetworkCapture

            if (canRecordNetwork) {
                // The unversioned recorder can run with older cores, so this router method must be feature-detected.
                const isIngestionEndpoint = isFunction(this._instance.requestRouter.isIngestionEndpoint)
                    ? this._instance.requestRouter.isIngestionEndpoint.bind(this._instance.requestRouter)
                    : undefined
                plugins.push(
                    networkPlugin({
                        ...buildNetworkRequestOptions(
                            this._instance.config,
                            this._networkPayloadCapture,
                            isIngestionEndpoint
                        ),
                        // Only new cores default this private option to true. Old cores loading the
                        // unversioned recorder lack it and must retain legacy fetch delegation.
                        captureFetchSynchronously: this._instance.config.__preview_replay_sync_fetch === true,
                        returnFetchResponseEarly: this._instance.config.__preview_replay_early_fetch_response === true,
                    })
                )
            } else {
                logger.info('NetworkCapture not started because we are on localhost.')
            }
        }

        return plugins
    }

    private _stripUrlHash(url: string): string {
        return this._instance.config.disable_capture_url_hashes ? stripUrlHash(url) : url
    }

    private _maskReplayUrl(url: string, forceStripHash: boolean = false): string | undefined {
        const href = forceStripHash ? stripUrlHash(url) : this._stripUrlHash(url)
        const paramsToMask = this._instance.config.mask_personal_data_properties
            ? [...PERSONAL_DATA_URL_PARAMS, ...(this._instance.config.custom_personal_data_properties || [])]
            : []

        return this._maskUrl(maskQueryParams(href, paramsToMask, MASKED))
    }

    private _maskUrl(url: string): string | undefined {
        const userSessionRecordingOptions = this._instance.config.session_recording

        // userSessionRecordingOptions.maskNetworkRequestFn is deprecated, fallback to it
        if (userSessionRecordingOptions.maskCapturedNetworkRequestFn) {
            const result = userSessionRecordingOptions.maskCapturedNetworkRequestFn({
                name: url,
            } as any)
            // CapturedNetworkRequest uses 'name' for URL, but also check 'url' for compatibility
            return result?.name ?? (result as any)?.url
        }

        if (userSessionRecordingOptions.maskNetworkRequestFn) {
            const result = userSessionRecordingOptions.maskNetworkRequestFn({
                url,
            })
            return result?.url
        }

        return url
    }

    private _tryRRWebMethod(queuedRRWebEvent: QueuedRRWebEvent): boolean {
        // rrweb would deliver it through the other instance's emit, into that instance's recording
        if (rrwebOwnedByOther(this)) {
            return false
        }
        // not queued either: a retry after an opt-in would send data produced while opted out
        if (this._instance.has_opted_out_capturing()) {
            return false
        }
        try {
            queuedRRWebEvent.rrwebMethod()
            return true
        } catch (e) {
            this._rrwebMethodFailures += 1
            const message = String((e as Error | undefined)?.message ?? e)
            // other errors can carry page text from user masking callbacks, so only rrweb's own not-recording errors are reported
            this._lastRrwebMethodError = RRWEB_NOT_RECORDING_ERROR.test(message) ? message : 'other'
            this._rrwebRecordingAtLastFailure = getRRWebRecord()?.isRecording?.()
            // Sometimes a race can occur where the recorder is not fully started yet
            if (this._queuedRRWebEvents.length < 10) {
                this._queuedRRWebEvents.push({
                    enqueuedAt: queuedRRWebEvent.enqueuedAt || Date.now(),
                    attempt: queuedRRWebEvent.attempt + 1,
                    rrwebMethod: queuedRRWebEvent.rrwebMethod,
                })
            } else {
                logger.warn('could not emit queued rrweb event.', e, queuedRRWebEvent)
            }

            return false
        }
    }

    private _tryAddCustomEvent(tag: string, payload: any): boolean {
        const added = this._tryRRWebMethod(newQueuedEvent(() => getRRWebRecord()!.addCustomEvent(tag, payload)))
        if (!added) {
            this._scheduleRrwebRestartCheck()
        }
        return added
    }

    private _canCaptureJsonLd(): boolean {
        return (
            this._jsonLdCaptureReady &&
            this._instance.config.session_recording?.captureJsonLd === true &&
            !this._urlTriggerMatching.urlBlocked &&
            this._isIdle !== true
        )
    }

    private _tryAddJsonLdEvent(jsonLd: unknown): boolean {
        if (!this._canCaptureJsonLd() || rrwebOwnedByOther(this)) {
            return false
        }
        try {
            const rrwebRecord = getRRWebRecord()
            if (!rrwebRecord) {
                return false
            }
            rrwebRecord.addCustomEvent(JSON_LD_EVENT_TAG, jsonLd)
            return this._canCaptureJsonLd()
        } catch {
            return false
        }
    }

    private _scheduleJsonLdScan(force = false): void {
        // Run the scan after the current rrweb event updates the JSON-LD capture state.
        // oxlint-disable-next-line compat/compat
        Promise.resolve().then(() => this._jsonLdCapture?.scan(force))
    }

    private _pageViewFallBack() {
        try {
            if (this._instance.config.capture_pageview || !window) {
                return
            }
            // Preserve the previous normalization behavior for this fallback (e.g. https://test.com -> https://test.com/)
            // while still applying query masking. This path was already hashless before disable_capture_url_hashes.
            // oxlint-disable-next-line compat/compat
            const url = new URL(window.location.href)
            const currentUrl = this._maskReplayUrl(url.origin + url.pathname + url.search)
            if (this._lastHref !== currentUrl) {
                this._lastHref = currentUrl
                this._tryAddCustomEvent('$url_changed', { href: currentUrl })
            }
        } catch {
            // If URL processing fails, don't capture anything
        }
    }

    private _processQueuedEvents() {
        if (this._queuedRRWebEvents.length) {
            // if rrweb isn't ready to accept events earlier, then we queued them up.
            // now that `emit` has been called rrweb should be ready to accept them.
            // so, before we process this event, we try our queued events _once_ each
            // we don't want to risk queuing more things and never exiting this loop!
            // if they fail here, they'll be pushed into a new queue
            // and tried on the next loop.
            // there is a risk of this queue growing in an uncontrolled manner.
            // so its length is limited elsewhere
            // for now this is to help us ensure we can capture events that happen
            // and try to identify more about when it is failing
            const itemsToProcess = [...this._queuedRRWebEvents]
            this._queuedRRWebEvents = []
            itemsToProcess.forEach((queuedRRWebEvent) => {
                if (Date.now() - queuedRRWebEvent.enqueuedAt <= TWO_SECONDS) {
                    this._tryRRWebMethod(queuedRRWebEvent)
                }
            })
        }
    }

    private _tryTakeFullSnapshot(): boolean {
        const taken = this._tryRRWebMethod(newQueuedEvent(() => getRRWebRecord()!.takeFullSnapshot()))
        if (!taken) {
            this._scheduleRrwebRestartCheck()
        }
        return taken
    }

    private _scheduleRrwebRestartCheck(): void {
        const stopRrweb = this._stopRrweb
        if (!stopRrweb || this._rrwebRestartCheckPending) {
            return
        }
        this._rrwebRestartCheckPending = true
        // deferred so a restart never runs inside the old recorder's emit, whose in-flight event would land after the new snapshot
        setTimeout(() => {
            this._rrwebRestartCheckPending = false
            this._restartRrwebIfNotRecording(stopRrweb)
        }, 0)
    }

    // another rrweb recorder's stop clears the module-level recording flag, leaving this one emitting
    // incremental events that can never be played back, so start a fresh recorder to take a full snapshot
    private _restartRrwebIfNotRecording(stopRrweb: listenerHandler): void {
        const now = Date.now()
        if (
            this._stopRrweb !== stopRrweb ||
            this._rrwebStartInProgress ||
            !this._rrwebEmittedMeta ||
            this._rrwebAttached ||
            !['interactive', 'complete'].includes(document?.readyState ?? '') ||
            (!isUndefined(this._lastRrwebRestartAt) && now - this._lastRrwebRestartAt < FIVE_MINUTES)
        ) {
            return
        }
        this._lastRrwebRestartAt = now
        this._rrwebRestarts += 1
        logger.warn('rrweb stopped recording while replay was started, restarting it')
        const restart = () => {
            this._stopRrweb = undefined
            // the old recorder's teardown runs host callbacks, so a stop they request is recorded here as it is during record()
            const teardown = { stopRequested: false, startRequested: false }
            this._rrwebStartInProgress = teardown
            try {
                this._stopRrwebRecorder(stopRrweb)
            } finally {
                this._rrwebStartInProgress = undefined
            }
            this._queuedRRWebEvents = []
            if (
                (teardown.stopRequested && !teardown.startRequested) ||
                this._instance.config.disable_session_recording ||
                this._instance.has_opted_out_capturing()
            ) {
                return
            }
            this._startRecorder()
        }
        // keeps CSSOM-inserted rule sources across the restart, as the session rotation restart does
        const handoff = getRRWebRecord()?.withStyleRuleSourceHandoff
        this._isRestartingRrweb = true
        try {
            if (handoff) {
                handoff(stopRrweb, restart)
            } else {
                restart()
            }
        } finally {
            this._isRestartingRrweb = false
        }
        if (this.isStarted) {
            this._tryAddCustomEvent('$replay_recorder_restarted', { reason: 'rrweb_not_recording' })
        }
    }

    private get _fullSnapshotIntervalMillis(): number {
        if (this._strategy?.hasPendingTriggers(this.sessionId) && !['sampled', 'active'].includes(this.status)) {
            const configuredInterval = this._instance.config.session_recording?.trigger_pending_buffer_interval_millis
            return isNumber(configuredInterval) &&
                Number.isFinite(configuredInterval) &&
                configuredInterval >= MIN_TRIGGER_PENDING_BUFFER_INTERVAL_MILLIS &&
                configuredInterval <= MAX_TRIGGER_PENDING_BUFFER_INTERVAL_MILLIS
                ? configuredInterval
                : ONE_MINUTE
        }

        return this._instance.config.session_recording?.full_snapshot_interval_millis ?? FIVE_MINUTES
    }

    private _scheduleFullSnapshot(): void {
        if (this._fullSnapshotTimer) {
            clearInterval(this._fullSnapshotTimer)
        }
        // we don't schedule snapshots while idle
        if (this._isIdle === true) {
            return
        }

        const interval = this._fullSnapshotIntervalMillis
        if (!interval) {
            return
        }

        this._fullSnapshotTimer = setInterval(() => {
            this._tryTakeFullSnapshot()
        }, interval)
    }

    private _onTriggerActivated(triggerType?: TriggerType): void {
        // V2 event-trigger matches release the interaction hold here (V1's release lives in
        // _activateTrigger). URL and linked-flag activations never release — they fire
        // without a human present.
        if (triggerType === 'event') {
            this._releaseHoldAndFlush()
        }
        if (this._urlTriggerMatching.urlBlocked || !['sampled', 'active'].includes(this.status)) {
            return
        }
        this._scheduleFullSnapshot()
    }

    private _pauseRecording() {
        // we check _urlBlocked not status, since more than one thing can affect status
        if (this._urlTriggerMatching.urlBlocked) {
            return
        }

        // we can't flush the buffer here since someone might be starting on a blocked page.
        // and we need to be sure that we don't record that page,
        // so we might not get the below custom event, but events will report the paused status.
        // which will allow debugging of sessions that start on blocked pages
        this._urlTriggerMatching.urlBlocked = true
        this._jsonLdCapture?.scan()

        // Clear the snapshot timer since we don't want new snapshots while paused
        clearInterval(this._fullSnapshotTimer)

        logger.info('recording paused due to URL blocker')
        this._tryAddCustomEvent('recording paused', { reason: 'url blocker' })
    }

    private _resumeRecording() {
        // we check _urlBlocked not status, since more than one thing can affect status
        if (!this._urlTriggerMatching.urlBlocked) {
            return
        }

        // Baseline JSON-LD while capture is suppressed so blocked-page mutations cannot emit after resume.
        this._jsonLdCapture?.scan()
        this._urlTriggerMatching.urlBlocked = false

        this._tryTakeFullSnapshot()
        this._scheduleJsonLdScan()
        this._scheduleFullSnapshot()

        this._tryAddCustomEvent('recording resumed', { reason: 'left blocked url' })
        logger.info('recording resumed')
    }

    private _activateTrigger(triggerType: TriggerType, matchDetail?: string) {
        // Event triggers are explicit "this session matters" evidence and release the
        // interaction hold; URL triggers only scope where recording is allowed and never do.
        // Must run before the pending-trigger short-circuit below: with triggerMatchType
        // 'any' a URL trigger may already have satisfied the combined status, making this
        // activation a no-op — the hold release must still happen.
        if (triggerType === 'event') {
            this._releaseHoldAndFlush()
        }

        // V1 only: V2 uses per-group activation and never calls this method
        // Prevent re-entry: if we're already activating a trigger, skip to avoid infinite recursion
        // This can happen when _reportStarted emits custom events that match the trigger condition
        if (this._isActivatingTrigger) {
            return
        }

        if (!this._strategy?.hasPendingTriggers(this.sessionId)) {
            return
        }

        this._isActivatingTrigger = true
        try {
            // V1: Write trigger activation to persistence
            // (V2 handles this per-group via TriggerGroupMatching.activateTrigger)
            const persistenceKey =
                triggerType === 'url'
                    ? SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION
                    : SESSION_RECORDING_EVENT_TRIGGER_ACTIVATED_SESSION

            this._instance.persistence?.register({
                [persistenceKey]: this.sessionId,
            })

            this._strategy?.updateActiveTriggers(this.sessionId)
            this._onTriggerActivated()

            this._flushBuffer()
            this._reportStarted((triggerType + '_trigger_matched') as SessionStartReason, {
                [triggerType === 'url' ? 'matchedUrl' : 'matchedEvent']: matchDetail,
            })
        } finally {
            this._isActivatingTrigger = false
        }
    }

    get isStarted(): boolean {
        return !!this._stopRrweb
    }

    get _remoteConfig(): SessionRecordingPersistedConfig | undefined {
        const persistedConfig: any = this._instance.get_property(SESSION_RECORDING_REMOTE_CONFIG)
        if (!persistedConfig) {
            return undefined
        }
        let parsedConfig: SessionRecordingPersistedConfig
        try {
            parsedConfig = isObject(persistedConfig) ? persistedConfig : JSON.parse(persistedConfig)
        } catch (e) {
            // Do not unregister here: the SDK only registers structured configs, and this read path should
            // ignore corrupt legacy/external values without mutating persistence.
            logger.warn('persisted remote config for session recording is invalid and will be ignored', e)
            return undefined
        }

        // Only check TTL if recording hasn't started yet
        // Once started, trust the config until a hard page load
        // A rotation restart is briefly not-started between stop() and start(); it keeps that trust
        if (!this.isStarted && !this._isRestartingForSessionIdChange && !this._isRestartingRrweb) {
            // default to now so that configs persisted by older SDK versions
            // (which never set cache_timestamp) are treated as fresh
            const cacheTimestamp = parsedConfig.cache_timestamp ?? Date.now()
            if (Date.now() - cacheTimestamp > RECORDING_REMOTE_CONFIG_TTL_MS) {
                logger.info('persisted remote config for session recording is stale and will be ignored', {
                    cacheTimestamp,
                    persistedConfig,
                })
                // Core needs the persisted config to reach its refresh path when recording restarts.
                return undefined
            }
        }

        return parsedConfig as SessionRecordingPersistedConfig
    }

    private _checkOverride(key: string, overrideFunction: () => void, clearOverride: () => void): void {
        const overrideFlag: boolean = this._instance.get_property(key) as boolean
        if (overrideFlag) {
            overrideFunction()

            // Clean up the override flag after applying it
            clearOverride()
        }
    }

    start(startReason?: SessionStartReason) {
        const config = this._remoteConfig
        if (!config) {
            logger.info('remote config must be stored in persistence before recording can start')
            return
        }

        // before any state is set up, when it is already certain that this recorder cannot start
        if (!this._canAskForRrweb()) {
            return
        }

        // A restart before a deferred stop drains: carry its held buffer now, because the
        // fresh-start hold below overwrites that state. A held buffer cannot flush, so draining the
        // queue into it is safe, unless it would be discarded or can't grow anyway. An unheld one
        // is still dropped, not flushed: the bailed-out cleanup would have cleared it, and flushing
        // it here would ship the prior session's snapshots with the new distinct_id (#3822).
        // Invalidating also bumps the generation so the prior stop's async cleanup cannot tear
        // down this new recorder, and a later stop() is not mistaken for the old one.
        if (this._isStoppingAfterCompression) {
            if (
                this._flushHold.status === 'draining_held' &&
                !this._discardHeldBufferOnStop &&
                !this._flushHold.overflowed
            ) {
                // an override may have released the hold, but this drain must not flush mid-restart;
                // stay in draining_held (with releasedWhileDraining: false) so _captureSnapshotBuffered
                // still records overflowed=true if the drain hits the cap.
                const priorReleased = this._flushHold.releasedWhileDraining
                this._flushHold = { ...this._flushHold, releasedWhileDraining: false }
                this._drainCompressionQueueSync()
                if (this._flushHold.status === 'draining_held') {
                    this._flushHold = { ...this._flushHold, releasedWhileDraining: priorReleased }
                }
            }
            this._clearOrCarryHeldBuffer()
            this._invalidateCompressionQueue()
        }

        // any epoch that starts without confirmed user activity is held until there's
        // evidence someone cares (interaction, event trigger, or explicit override) —
        // a tab nobody touches (prefetch, background load) must not ship a billable
        // recording. Rotation-born epochs re-set this in _rotateEpoch
        // after this returns. Guarded on isStarted so a re-entrant start() on a live
        // held recorder (e.g. a remote-config refresh) cannot release a hold that only
        // interaction evidence should release.
        if (!this.isStarted) {
            const holdFreshStart = this._isIdle !== false && !this._suppressNextFreshStartHold
            this._setFlushHold(holdFreshStart ? 'no_interaction_since_recording_started' : undefined, {
                shipsOnUnload: holdFreshStart,
            })
            this._suppressNextFreshStartHold = false
            this._discardHeldBufferOnStop = false
        }

        // We want to ensure the sessionManager is reset if necessary on loading the recorder
        const { sessionId, windowId, sessionStartTimestamp } = this._sessionManager.checkAndGetSessionAndWindowId()
        this._sessionId = sessionId
        this._windowId = windowId
        this._sessionStartTimestamp = sessionStartTimestamp

        // a re-entrant start() on a live recorder keeps the context rrweb was started with
        if (!this.isStarted) {
            this._heldDataContextAtStart = this._heldDataContext()
        }
        this._adoptHeldBufferCarriedAcrossStop()

        // pick up snapshots a timing gate held when the previous page in this tab unloaded
        this._restorePendingBuffer()

        // Reset first full snapshot tracking for the new session
        this._instance.persistence?.unregister(SESSION_RECORDING_FIRST_FULL_SNAPSHOT_TIMESTAMP)

        if (config?.endpoint) {
            this._endpoint = config?.endpoint
        }

        // Initialize the appropriate strategy based on config version
        const isV2 = config?.version === 2 && config?.triggerGroups && config.triggerGroups.length > 0

        const stopGeneration = this._stopGeneration
        // V1 reuses the shared matchers, so stopping it would drop live linked-flag tracking
        if (this._strategy instanceof V2TriggerGroupStrategy) {
            this._strategy.stop()
        }
        if (isV2) {
            // V2 never reads the shared V1 matcher, so a listener it still holds would outlive the switch.
            this._linkedFlagMatching.stop()
            this._strategy = new V2TriggerGroupStrategy(
                this._instance,
                this._urlTriggerMatching,
                this._reportStarted.bind(this),
                this._tryAddCustomEvent.bind(this),
                this._onTriggerActivated.bind(this)
            )
        } else {
            this._strategy = new V1RecordingStrategy(
                this._instance,
                this._urlTriggerMatching,
                this._eventTriggerMatching,
                this._linkedFlagMatching,
                this._reportStarted.bind(this),
                this._tryTakeFullSnapshot.bind(this),
                this._onTriggerActivated.bind(this)
            )
        }

        // Let the strategy configure itself
        const strategy = this._strategy
        strategy.onRemoteConfig(config)
        // host hooks and flags callbacks that run while the strategy configures itself can stop recording
        // an opt-out from an older core does not stop the recorder, so stop here
        if (stopGeneration === this._stopGeneration && this._instance.has_opted_out_capturing()) {
            this.stop()
        }
        if (stopGeneration !== this._stopGeneration) {
            // drops matchers set up after the stop, unless a nested start() has since taken over
            if (this._strategy === strategy) {
                strategy.stop()
            }
            return
        }

        // Setup event trigger listeners via strategy
        this._removeEventTriggerCaptureHook?.()
        this._removeEventTriggerCaptureHook = this._strategy.setupEventTriggerListeners(
            this._instance.on.bind(this._instance, 'eventCaptured'),
            this.sessionId,
            (triggerType, matchDetail) => this._activateTrigger(triggerType, matchDetail)
        )

        this._checkOverride(
            SESSION_RECORDING_OVERRIDE_SAMPLING,
            () => {
                this.overrideSampling()
            },
            () => this._instance.persistence?.unregister(SESSION_RECORDING_OVERRIDE_SAMPLING)
        )
        this._checkOverride(
            SESSION_RECORDING_OVERRIDE_LINKED_FLAG,
            () => {
                this.overrideLinkedFlag()
            },
            () => this._instance.persistence?.unregister(SESSION_RECORDING_OVERRIDE_LINKED_FLAG)
        )
        this._checkOverride(
            SESSION_RECORDING_OVERRIDE_EVENT_TRIGGER,
            () => {
                this.overrideTrigger('event')
            },
            () => this._instance.persistence?.unregister(SESSION_RECORDING_OVERRIDE_EVENT_TRIGGER)
        )
        this._checkOverride(
            SESSION_RECORDING_OVERRIDE_URL_TRIGGER,
            () => {
                this.overrideTrigger('url')
            },
            () => this._instance.persistence?.unregister(SESSION_RECORDING_OVERRIDE_URL_TRIGGER)
        )

        // Let strategy make sampling decisions
        this._strategy.makeSamplingDecisions(this.sessionId)
        if (stopGeneration === this._stopGeneration && this._instance.has_opted_out_capturing()) {
            this.stop()
        }
        if (stopGeneration !== this._stopGeneration) {
            return
        }
        // before _startRecorder reads the masking config: the other recorder's teardown runs host
        // callbacks, which can change that config, or stop or opt out this instance
        const hasRrweb = this._takeRrweb()
        if (stopGeneration === this._stopGeneration && this._instance.has_opted_out_capturing()) {
            this.stop()
        }
        if (stopGeneration !== this._stopGeneration) {
            return
        }
        if (hasRrweb) {
            this._startRecorder()
        }

        // not a start nested in the handover of an outer start, which is still to finish
        if (!this.isStarted && !this._rrwebStartInProgress && rrwebOwnedByOther(this)) {
            // refused, so drop what this start set up: the matchers, their hooks and the fresh-start hold
            this._teardown()
            this._releaseHoldAfterStop()
            this._listenForNextSession()
            return
        }

        // a stop inside record()'s first emits leaves nothing to attach listeners to
        if (this._rrwebError || !this.isStarted) {
            return
        }

        // the session listener below takes over
        this._nextSessionIdListener?.()
        this._nextSessionIdListener = undefined

        // calling addEventListener multiple times is safe and will not add duplicates
        addEventListener(window, 'beforeunload', this._onBeforeUnload)
        // registered after _startRecorder so rrweb's own pagehide listener runs first:
        // it synchronously flushes deferred stylesheet mutations, and this later
        // listener then ships them (beforeunload has already fired, so nothing else will)
        addEventListener(window, 'pagehide', this._onPageHide)
        addEventListener(window, 'offline', this._onOffline)
        addEventListener(window, 'online', this._onOnline)
        addEventListener(document, 'visibilitychange', this._onVisibilityChange)
        addEventListener(window, 'storage', this._onStorage)

        if (!this._onSessionIdListener && isFunction(this._sessionManager.onSessionId)) {
            this._onSessionIdListener = this._sessionManager.onSessionId(this._onSessionIdCallback)
        }

        // NB: SessionIdManager.on was only added in posthog-js 1.268.6. This recorder chunk is loaded
        // from the CDN and can run against an older bundled core that has no `on` method, so guard the
        // call to degrade gracefully (recording still starts, it just skips the forced-idle-reset listener)
        // rather than throwing a TypeError during start().
        if (!this._onSessionIdleResetForcedListener && isFunction(this._sessionManager.on)) {
            this._onSessionIdleResetForcedListener = this._sessionManager.on('forcedIdleReset', () => {
                // a session was forced to reset due to idle timeout and lack of activity
                this._clearConditionalRecordingPersistence()
                this._isIdle = 'unknown'
                this.stop()
                // wait for the next session to start so recording resumes automatically; listen once,
                // so a refused restart does not keep re-checking every later session
                this._listenForNextSession({ once: true })
            })
        } else if (!isFunction(this._sessionManager.on)) {
            logger.warn(
                'bundled core has no SessionIdManager.on (requires posthog-js >= 1.268.6); ' +
                    'recording will start but skip forced-idle-reset handling'
            )
        }

        if (isNullish(this._removePageViewCaptureHook)) {
            // :TRICKY: rrweb does not capture navigation within SPA-s, so hook into our $pageview events to get access to all events.
            //   Dropping the initial event is fine (it's always captured by rrweb).
            this._removePageViewCaptureHook = this._instance.on('eventCaptured', (event) => {
                // If anything could go wrong here,
                // it has the potential to block the main loop,
                // so we catch all errors.
                try {
                    if (event.event === '$pageview') {
                        const href = event?.properties.$current_url
                            ? this._maskReplayUrl(event.properties.$current_url)
                            : ''
                        if (!href) {
                            return
                        }
                        this._tryAddCustomEvent('$pageview', { href })
                    }
                } catch (e) {
                    logger.error('Could not add $pageview to rrweb session', e)
                }
            })
        }

        if (this.status === ACTIVE) {
            this._reportStarted(startReason || 'recording_initialized')
        }
    }

    // True while _onSessionIdCallback is orchestrating a rotation (emitting old-session tail
    // markers, restarting rrweb, and emitting new-session start markers). Prevents any
    // synchronous rrweb emit during that window (e.g. _pageViewFallBack or stop-time mutations)
    // from re-entering _updateWindowAndSessionIds and triggering a duplicate restart.
    private _isHandlingSessionIdChange = false

    private _onSessionIdCallback: SessionIdChangedCallback = (sessionId, windowId, changeReason) => {
        if (!changeReason) return

        // Skip if session hasn't actually changed (callback might fire multiple times)
        if (sessionId === this._sessionId && windowId === this._windowId) {
            return
        }

        const wasHandlingSessionIdChange = this._isHandlingSessionIdChange
        this._isHandlingSessionIdChange = true
        const stopGeneration = this._stopGeneration
        try {
            const wasLikelyReset = changeReason.noSessionId
            const shouldLinkSessions =
                !wasLikelyReset && (changeReason.activityTimeout || changeReason.sessionPastMaximumLength)

            // Capture old IDs before start() updates them
            const oldSessionId = this._sessionId
            const oldWindowId = this._windowId

            if (shouldLinkSessions && this.isStarted) {
                this._tryAddCustomEvent('$session_ending', {
                    currentSessionId: oldSessionId,
                    currentWindowId: oldWindowId,
                    nextSessionId: sessionId,
                    nextWindowId: windowId,
                    changeReason,
                    // we'll need to correct the time of this if it's captured when idle
                    // so we don't extend reported session time with a debug event
                    lastActivityTimestamp: this._lastActivityTimestamp,
                    flushed_size: this._flushedSizeTracker?.currentTrackedSize(oldSessionId),
                })
            }

            // If the session rotated after exceeding the recording idle threshold without any
            // intervening non-interactive rrweb event (e.g. a suspended tab waking to an external
            // capture or session check), mark idle now so the pinned sessionIdle marker lands on
            // the old session after $session_ending (preserving chronological order and non-strict
            // minimum duration) and the rotation-born epoch starts held.
            const now = Date.now()
            if (this._isIdle !== true && now - this._lastActivityTimestamp > this._sessionIdleThresholdMilliseconds) {
                this._isIdle = true
                clearInterval(this._fullSnapshotTimer)
                if (this.isStarted) {
                    this._tryAddCustomEvent('sessionIdle', {
                        eventTimestamp: now,
                        lastActivityTimestamp: this._lastActivityTimestamp,
                        threshold: this._sessionIdleThresholdMilliseconds,
                        bufferLength: this._buffer.data.length,
                        bufferSize: this._buffer.size,
                        sessionId: oldSessionId,
                        windowId: oldWindowId,
                    })
                    this._flushBuffer()
                }
            }

            // a before_send on the $session_ending or sessionIdle flush can stop or discard the
            // recorder; the restart below must not bring it back
            if (stopGeneration !== this._stopGeneration) {
                this._sessionId = sessionId
                this._windowId = windowId || ''
                return
            }

            // Reset first full snapshot timestamp for the new session
            this._instance.persistence?.unregister(SESSION_RECORDING_FIRST_FULL_SNAPSHOT_TIMESTAMP)

            if (!rrwebOwnedByOther(this)) {
                getRRWeb()?.resetMaxDepthState?.()
            }

            // Restart explicitly here instead of relying on $session_id_change re-entering
            // _updateWindowAndSessionIds through rrweb's emit path. This guarantees a single
            // deterministic restart regardless of idle state, blocked URLs, or stopped state,
            // while preserving the exact event sequence:
            // old:$session_ending -> new:Meta -> new:FullSnapshot -> new:config -> new:$session_id_change -> new:$session_starting.
            this._rotateEpoch(oldSessionId !== sessionId)

            if (!this.isStarted) {
                this._sessionId = sessionId
                this._windowId = windowId || ''
                return
            }

            this._tryAddCustomEvent('$session_id_change', { sessionId, windowId, changeReason })

            if (shouldLinkSessions) {
                this._tryAddCustomEvent('$session_starting', {
                    previousSessionId: oldSessionId,
                    previousWindowId: oldWindowId,
                    nextSessionId: sessionId,
                    nextWindowId: windowId,
                    changeReason,
                    // we'll need to correct the time of this if it's captured when idle
                    // so we don't extend reported session time with a debug event
                    lastActivityTimestamp: this._lastActivityTimestamp,
                })
            }

            // always re-decide for the new session — guarding on the persisted config here would skip
            // V2 trigger groups and post-reset() sessions, leaving them undecided (= ACTIVE, unsampled)
            this._strategy?.makeSamplingDecisions(sessionId)
        } finally {
            this._isHandlingSessionIdChange = wasHandlingSessionIdChange
        }
    }

    private _teardown() {
        window?.removeEventListener('beforeunload', this._onBeforeUnload)
        window?.removeEventListener('offline', this._onOffline)
        window?.removeEventListener('online', this._onOnline)
        document?.removeEventListener('visibilitychange', this._onVisibilityChange)
        window?.removeEventListener('storage', this._onStorage)

        this._removePageViewCaptureHook?.()
        this._removePageViewCaptureHook = undefined
        this._onSessionIdleResetForcedListener?.()
        this._onSessionIdleResetForcedListener = undefined

        this._teardownEpoch()

        this._stopRecordingProducers(false)

        this._invalidateCompressionQueue()
    }

    // Invalidate any in-flight async compression work so it does not capture events
    // after stop()/discard() has cleared the buffer or after a future restart.
    private _invalidateCompressionQueue() {
        this._compressionQueueGeneration += 1
        this._pendingCompressionEvents = []
        this._queuedCompressionEvents = 0
        this._compressionQueue = undefined
        this._isStoppingAfterCompression = false
        if (this._flushHold.status === 'draining_held') {
            this._flushHold = { status: 'open' }
        }
    }

    private _stopRecordingProducers(preserveStyleRuleSourceHandoff = false) {
        if (!preserveStyleRuleSourceHandoff) {
            this._styleRuleSourceHandoff?.cancel()
        }
        this._mutationThrottler?.stop()

        // Clear any queued rrweb events to prevent memory leaks from closures
        this._queuedRRWebEvents = []

        this._jsonLdCapture?.stop()
        this._jsonLdCapture = undefined
        this._jsonLdCaptureReady = false
        // rrweb's stop closure must neither abort the teardown that follows nor leave
        // _stopRrweb set, which would keep isStarted reporting a stopped recorder
        if (this._rrwebStartInProgress) {
            // the recorder being started has no stop handle yet, so stop it once record() returns
            this._rrwebStartInProgress.stopRequested = true
            this._rrwebStartInProgress.startRequested = false
        }
        if (this._stopRrweb) {
            this._stopRrwebRecorder(this._stopRrweb)
        }
        this._stopRrweb = undefined
    }

    private _stopRrwebRecorder(stopRrweb: listenerHandler): void {
        // rrweb's teardown runs host callbacks, and one of them can stop this recorder again. The
        // call already running finishes the teardown, so the nested one must not report it as done.
        if (this._rrwebStopInProgress === stopRrweb) {
            return
        }
        const outerStop = this._rrwebStopInProgress
        this._rrwebStopInProgress = stopRrweb
        try {
            stopRrweb()
            this._rrwebLiveRecorders -= 1
        } catch (e) {
            // still counted as live: the teardown may not have reached rrweb's observers
            logger.warn('could not stop rrweb', e)
        }
        this._rrwebStopInProgress = outerStop
        if (!outerStop) {
            this._releaseRrweb()
        }
    }

    // Another instance may record only once none of this instance's recorders can still be observing
    // the page, because those observers apply this instance's masking. A recorder whose stop threw
    // stays counted, so this instance then keeps rrweb for the rest of the page.
    private _releaseRrweb(): void {
        const rrweb = getRRWeb()
        if (rrweb?.recorderOwner === this && this._rrwebLiveRecorders <= 0) {
            rrweb.recorderOwner = undefined
        }
    }

    private _stopWaitingForNextSession(): void {
        this._nextSessionIdListener?.()
        this._nextSessionIdListener = undefined
    }

    /**
     * Another instance on the page calls this just before it starts recording. This instance stops
     * its recorder through the normal stop(), which releases rrweb unless the stop failed. It does
     * nothing while it is starting, stopping or restarting its recorder, and the caller then does
     * not start.
     *
     * The caller can be a recorder from another bundle, so this name must not be mangled.
     */
    stopRrwebForOtherInstance(): void {
        if (
            !this._stopRrweb ||
            this._rrwebStartInProgress ||
            this._rrwebStopInProgress ||
            this._isRestartingForSessionIdChange ||
            this._isRestartingRrweb
        ) {
            return
        }
        logger.info('stopping because another PostHog instance on this page started recording')
        this.stop()
        this._listenForNextSession()
    }

    // A recorder that is not running has no session listeners, so listen for new sessions here, as
    // the forced idle reset does: a new session is a start check, as it is for a running recorder.
    private _listenForNextSession({ once = false } = {}): void {
        if (!this._nextSessionIdListener && isFunction(this._sessionManager.onSessionId)) {
            // its own function, because removing a listener removes every registration of that function
            this._nextSessionIdListener = this._sessionManager.onSessionId((sessionId, windowId, changeReason) => {
                if (once) {
                    this._stopWaitingForNextSession()
                }
                this._onSessionIdCallback(sessionId, windowId, changeReason)
            })
        }
    }

    private _warnRrwebOwnedByOther(reason: string): void {
        if (this._hasWarnedRrwebOwnedByOther) {
            return
        }
        this._hasWarnedRrwebOwnedByOther = true
        // visible without debug mode, because recordings for this project silently stop otherwise
        // oxlint-disable-next-line no-console
        console.warn(
            LOGGER_PREFIX +
                ' Session recording did not start because another PostHog instance on this page is using the session recorder, and ' +
                reason +
                '. This instance checks again only at its next start check.'
        )
    }

    // false when another instance keeps rrweb and this one must not ask it to stop
    private _canAskForRrweb(): boolean {
        if (!rrwebOwnedByOther(this)) {
            return true
        }
        const owner = getRRWeb()?.recorderOwner as { stopRrwebForOtherInstance?: unknown } | undefined
        if (!isFunction(owner?.stopRrwebForOtherInstance)) {
            this._warnRrwebOwnedByOther('that instance cannot hand it over')
            return false
        }
        if (this._instance.has_opted_out_capturing()) {
            this._warnRrwebOwnedByOther('this instance sends no recording while the visitor is opted out')
            return false
        }
        return true
    }

    // The last instance to start records the page. The current owner stops its recorder first, so
    // its observers and its masking are gone before this instance calls record(). An instance that
    // sends nothing for this session leaves the owner alone.
    private _takeRrweb(): boolean {
        if (!rrwebOwnedByOther(this)) {
            return true
        }
        if (this._rrwebStartInProgress) {
            // a start from inside the teardown that an outer start of this instance is waiting for
            this._rrwebStartInProgress.startRequested = this._rrwebStartInProgress.stopRequested
            return false
        }
        if (!this._canAskForRrweb()) {
            return false
        }
        // DISABLED is never a waiting state: a pending trigger or linked flag reports BUFFERING and a
        // blocked URL reports PAUSED, and both may still send
        if (this.status === DISABLED) {
            this._warnRrwebOwnedByOther('this instance sends no recording for this session')
            return false
        }
        const owner = getRRWeb()?.recorderOwner as { stopRrwebForOtherInstance: () => void }
        // the owner's teardown runs host callbacks. A start of this recorder that they request waits
        // for the start that is running, as it does during record(); a stop ends that start.
        this._rrwebStartInProgress = { stopRequested: false, startRequested: false }
        try {
            owner.stopRrwebForOtherInstance()
        } catch (e) {
            logger.warn('the other PostHog instance could not stop its recorder', e)
        } finally {
            this._rrwebStartInProgress = undefined
        }
        if (rrwebOwnedByOther(this)) {
            this._warnRrwebOwnedByOther('that instance could not stop its recorder')
            return false
        }
        return true
    }

    private _stopAfterCompressionQueueDrains(): boolean {
        if (!this._compressionQueue || this._queuedCompressionEvents === 0) {
            return false
        }
        if (this._isStoppingAfterCompression) {
            return true
        }

        this._isStoppingAfterCompression = true
        if (this._flushHold.status === 'held') {
            // Transition to draining_held: externally stops reporting $sdk_debug_replay_flush_hold_reason
            // while still suppressing the final flush and preserving metadata for _clearOrCarryHeldBuffer().
            this._flushHold = { ...this._flushHold, status: 'draining_held', releasedWhileDraining: false }
        }
        const generation = this._compressionQueueGeneration
        this._clearFlushBufferTimer()
        // Stop rrweb synchronously so it cannot keep producing events while we wait
        // for the compression queue to drain and flush the already queued events.
        this._stopRecordingProducers()
        this._compressionQueue
            .catch(() => undefined)
            .then(() => {
                if (generation !== this._compressionQueueGeneration) {
                    return
                }

                this._isStoppingAfterCompression = false
                this._flushBuffer()
                this._clearOrCarryHeldBuffer()
                this._finishStop()
            })
            .catch(() => {
                // Keep stop() best-effort. Compression errors are handled per event,
                // but never let an unexpected queue failure block teardown.
                this._isStoppingAfterCompression = false
                this._finishStop()
            })

        return true
    }

    stop() {
        this._stopGeneration += 1
        this._stopWaitingForNextSession()
        this._checkOptOut()
        // Stop rrweb first: its teardown synchronously flushes any deferred
        // stylesheet mutations through the emit path, and they must reach the
        // buffer (or the compression queue, checked next) before the final
        // flush below, or they are cleared unshipped.
        this._stopRecordingProducers(false)

        if (this._stopAfterCompressionQueueDrains()) {
            return
        }

        // for a held (interaction-less) epoch the flush is suppressed; the held buffer is carried
        // to a same-session restart instead of being discarded
        this._flushBuffer()
        this._clearOrCarryHeldBuffer()
        this._finishStop()
    }

    private _finishStop() {
        this._releaseHoldAfterStop()
        this._teardown()
        logger.info('stopped')
    }

    // Release the internal hold once the epoch's buffer is gone. Must run AFTER the
    // flush-then-clear above: releasing it first would let the suppressed flush ship the held
    // buffer. The async stop path clears the externally reported reason immediately while keeping
    // this internal protection until compression drains. Without this cleanup a stopped or
    // discarded recorder keeps reporting a stale $sdk_debug_replay_flush_hold_reason on later
    // captured events, because the sdkDebugProperties getter still runs after stop() (the recorder
    // is torn down, not dropped).
    private _releaseHoldAfterStop() {
        this._setFlushHold(undefined)
    }

    // Runs after the final flush, so a non-empty buffer under a hold is data that never shipped.
    // An opt-out keeps it: it was recorded with consent, and it ships only if a later epoch adopts
    // it and is released. Rotations discard their held buffer directly in _endEpochForRotation().
    private _clearOrCarryHeldBuffer() {
        // a core older than this recorder never reports a later opt-out or user switch, so its
        // held data is discarded as it was before held data could be saved
        const mustDiscard =
            this._discardHeldBufferOnStop || !isFunction(this._instance.sessionRecording?.discardHeldDataOnStop)
        const held =
            this._flushHold.status === 'held' || this._flushHold.status === 'draining_held'
                ? this._flushHold
                : undefined
        if (mustDiscard) {
            this._heldBufferCarriedAcrossStop = undefined
        } else if (held && this._buffer.data.length > 0) {
            this._heldBufferCarriedAcrossStop = {
                buffer: this._buffer,
                overflowed: held.overflowed,
                reason: held.reason,
                shipsOnUnload: held.shipsOnUnload,
                context: this._heldDataContextAtStop(),
            }
        }
        this._clearBuffer()
    }

    // start() has already set this epoch's hold, so adopted data ships only when that hold releases
    // (or right away when an override released it while stopped)
    private _adoptHeldBufferCarriedAcrossStop() {
        const carried = this._heldBufferCarriedAcrossStop
        if (!carried) {
            return
        }
        if (
            carried.buffer.sessionId !== this._sessionId ||
            carried.buffer.windowId !== this._windowId ||
            this._buffer.data.length > 0 ||
            !this._canReuseHeldData(carried.context)
        ) {
            this._heldBufferCarriedAcrossStop = undefined
            return
        }
        this._heldBufferCarriedAcrossStop = undefined
        this._buffer = carried.buffer
        this._heldDataContextAtStart = carried.context
        if (this._flushHold.status !== 'held') {
            return
        }
        // a rotation-born hold must not become a fresh-start hold that ships on unload
        const shipsOnUnload = this._flushHold.shipsOnUnload && carried.shipsOnUnload
        this._setFlushHold(carried.reason, { shipsOnUnload, overflowed: carried.overflowed })
    }

    private _heldDataContext(): HeldDataContext {
        const config = this._instance.config.session_recording || {}
        return {
            // functions compare by reference; everything else is serialized now so a later in-place
            // edit counts as a change; RegExps serialize to {}, so they're tagged to stay distinct from strings
            masking: [
                this._remoteConfig?.masking,
                this._remoteConfig?.networkPayloadCapture,
                this._remoteConfig?.canvasRecording,
                config.canvasCapture?.maskRegionsFn,
                this._instance.config.disable_capture_url_hashes,
                this._instance.config.mask_personal_data_properties,
                this._instance.config.custom_personal_data_properties,
                ...MASKING_CONFIG_KEYS.map((key) => config[key]),
            ].map((value) =>
                isFunction(value)
                    ? value
                    : JSON.stringify(value ?? null, (_key, v) => (v instanceof RegExp ? { regexp: String(v) } : v))
            ),
            identifiedDistinctId:
                this._instance.get_property(USER_STATE) === USER_STATE_IDENTIFIED
                    ? this._instance.get_distinct_id()
                    : undefined,
        }
    }

    // the user who signed in after the epoch started owns its data too
    private _heldDataContextAtStop(): HeldDataContext {
        const current = this._heldDataContext()
        const atStart = this._heldDataContextAtStart ?? current
        return {
            masking: atStart.masking,
            identifiedDistinctId: atStart.identifiedDistinctId ?? current.identifiedDistinctId,
        }
    }

    // Saved events already went through rrweb's masking, so any masking change discards them.
    // An anonymous visitor signing in keeps them; a switch between identified users doesn't.
    private _canReuseHeldData(saved: HeldDataContext): boolean {
        const current = this._heldDataContext()
        const sameMasking = saved.masking.every((value, i) => value === current.masking[i])
        return (
            sameMasking &&
            (isUndefined(saved.identifiedDistinctId) || saved.identifiedDistinctId === current.identifiedDistinctId)
        )
    }

    // Core calls this on an opt-out or a switch between identified users, whether or not the
    // recorder is running: neither change stops a recorder by itself.
    discardHeldDataOnStop(): void {
        this._heldBufferCarriedAcrossStop = undefined
        this._discardHeldBufferOnStop = true
    }

    flushBeforeIdentityReset(): void {
        // a deferred stop has already torn rrweb down but still holds the tail for a later flush
        if (!this.isStarted && !this._isStoppingAfterCompression) {
            return
        }
        this._drainCompressionQueueSync()
        this._flushBuffer()
    }

    // End the outgoing session's epoch during rotation without tearing down instance-scoped
    // listeners (beforeunload, offline/online, visibilitychange, storage, $pageview hook, and
    // forced-idle reset listener). Only session-scoped state, producers, strategy, pagehide
    // (which must re-register after rrweb's own pagehide listener), and _onSessionIdListener
    // (which start() re-appends at the end of _sessionIdChangedHandlers) are torn down here.
    private _endEpochForRotation() {
        this._stopGeneration += 1
        // keeps the next-session listener: when the rotation restart is refused, the next session
        // checks again
        this._checkOptOut()
        // Stop rrweb first so any deferred stylesheet mutations flush synchronously into the
        // old session's buffer / compression queue before we drain and flush below.
        this._stopRecordingProducers(true)

        // Synchronous drain: the upcoming start() invalidates the compression queue, so a
        // deferred async drain would destroy the old session's tail.
        this._drainCompressionQueueSync()
        this._flushBuffer()

        // If a $snapshot capture hook re-entrantly started recording during _flushBuffer(),
        // stop that producer before clearing the buffer so the outer start() initializes cleanly.
        if (this._stopRrweb) {
            this._stopRecordingProducers(true)
        }

        // Rotations never carry a held buffer into the next session.
        this._heldBufferCarriedAcrossStop = undefined
        this._clearBuffer()

        // Preserve _lastLoggedFlushHold across the transient fresh-start hold in start().
        this._setFlushHold(undefined, { preserveLogDedup: true })

        this._teardownEpoch()

        this._invalidateCompressionQueue()
    }

    // The session-scoped part of _teardown(), which a rotation also ends.
    private _teardownEpoch() {
        clearInterval(this._fullSnapshotTimer)
        this._clearFlushBufferTimer()
        // Remove pagehide so start() re-registers it after rrweb's own pagehide listener.
        window?.removeEventListener('pagehide', this._onPageHide)

        // Unsubscribe _onSessionIdListener so start() re-appends it at the end of
        // _sessionIdChangedHandlers (matching full stop/start ordering and preventing
        // re-entrant _onSessionIdCallback during start() if a flush hook reset the session).
        this._onSessionIdListener?.()
        this._onSessionIdListener = undefined

        this._removeEventTriggerCaptureHook?.()
        this._removeEventTriggerCaptureHook = undefined
        this._strategy?.stop()
    }

    // ordering matters: the hold is set after _endEpochForRotation() (so the old epoch flushes
    // or discards per its own flag) and after start() (whose fresh-start reset would
    // otherwise clobber it); no flush can run synchronously in between
    private _isRestartingForSessionIdChange = false

    private _rotateEpoch(sessionIdChanged: boolean) {
        // a rotation born without interaction holds its epoch and starts it in the 'unknown'
        // state; an epoch never restarts confirmed idle (the emit path can adopt a rotation
        // with _isIdle === true, since confirmed-idle emits still run the 24-hour cap check)
        const holdNextEpoch = sessionIdChanged && this._isIdle !== false
        if (holdNextEpoch || this._isIdle === true) {
            this._isIdle = 'unknown'
        }
        const previousHandoff = this._styleRuleSourceHandoff
        const wasRestarting = this._isRestartingForSessionIdChange
        this._isRestartingForSessionIdChange = true
        // the new epoch's idle clock starts now, before teardown or the restart snapshot can emit
        this._lastActivityTimestamp = Date.now()
        let cancelSources: (() => void) | undefined
        // A stop/opt-out inside teardown or startup must cancel the entire replacement.
        const cancellation = {
            cancelled: false,
            cancel: (): void => {
                cancellation.cancelled = true
                previousHandoff?.cancel()
                cancelSources?.()
            },
        }
        this._styleRuleSourceHandoff = cancellation
        const rotate = () => {
            this._endEpochForRotation()
            // Clear conditional persistence (sampling/trigger overrides) AFTER the old epoch's
            // final flush in _endEpochForRotation() so a forced-in session does not lose its
            // override before its buffered tail ships.
            this._clearConditionalRecordingPersistence()
            if (
                cancellation.cancelled ||
                this._instance.config.disable_session_recording ||
                this._instance.has_opted_out_capturing()
            ) {
                cancellation.cancel()
                this._finishStop()
                return
            }
            // cost metrics are per-session; reset them only after the old recorder has
            // stopped (its teardown flush still records deferred stylesheet work, which
            // belongs to the old session) and before the new one takes its first snapshot
            this._lastSeenSnapshotCost = undefined
            // the drop counts are per-session too, so the new session starts at zero
            this._unstringifiableEventsDropped = 0
            this._throttledMutationsDropped = 0
            this._oversizedMutationsDropped = 0
            this._oversizedMutationBytesDropped = 0
            this._rrwebMethodFailures = 0
            this._lastRrwebMethodError = undefined
            this._rrwebRecordingAtLastFailure = undefined
            if (!rrwebOwnedByOther(this)) {
                getRRWeb()?.resetSnapshotCostState?.()
            }
            this.start('session_id_changed')
            if (
                // a stop then start inside record()'s first emits cancels this replacement but leaves a recorder running;
                // a refusal by another instance already ran _teardown() + _listenForNextSession() inside start()
                (cancellation.cancelled && !this.isStarted && !rrwebOwnedByOther(this)) ||
                this._instance.config.disable_session_recording ||
                this._instance.has_opted_out_capturing()
            ) {
                cancellation.cancel()
                this.discard({ discardProducerEvents: true })
            } else if (!this.isStarted && !this._rrwebStartInProgress?.startRequested) {
                // start() bailed out (e.g. missing remote config, _canAskForRrweb refusal, or
                // rrweb failed); clear any transient hold and finish full teardown so the
                // instance listeners preserved by _endEpochForRotation() do not leak.
                this._finishStop()
            }
        }
        try {
            const handoff = getRRWebRecord()?.withStyleRuleSourceHandoff
            if (handoff && this._stopRrweb) {
                handoff(this._stopRrweb, (cancel) => {
                    cancelSources = cancel
                    rotate()
                })
            } else {
                rotate()
            }
        } finally {
            this._styleRuleSourceHandoff = previousHandoff
            this._isRestartingForSessionIdChange = wasRestarting
        }
        // a cancelled or refused rotation has no epoch to hold; a rotation queued inside an
        // in-progress record() (_rrwebStartInProgress) still needs the rotation hold applied
        // so the replacement epoch does not inherit a fresh-start unload exemption.
        if (cancellation.cancelled || (!this.isStarted && !this._rrwebStartInProgress?.startRequested)) {
            return
        }
        const overflowed = this._flushHold.status === 'held' && this._flushHold.overflowed
        this._setFlushHold(holdNextEpoch ? 'no_interaction_since_session_rotated' : undefined, {
            shipsOnUnload: false,
            overflowed,
        })
    }

    private get _isFlushHeld(): boolean {
        return (
            this._flushHold.status === 'held' ||
            this._flushHold.status === 'suppressing' ||
            (this._flushHold.status === 'draining_held' && !this._flushHold.releasedWhileDraining)
        )
    }

    private get _flushHoldReason(): FlushHoldReason | undefined {
        return this._flushHold.status === 'held' ? this._flushHold.reason : undefined
    }

    private get _isHeldBufferOverflowed(): boolean {
        return (
            (this._flushHold.status === 'held' || this._flushHold.status === 'draining_held') &&
            this._flushHold.overflowed
        )
    }

    // Keep the hold and its reported reason synchronized during normal recording transitions.
    // Nothing else announces a held epoch - no flush is scheduled while held, so the log has to
    // happen here rather than on a flush that may never run.
    private _setFlushHold(
        reason: FlushHoldReason | undefined,
        { preserveLogDedup = false, shipsOnUnload = false, overflowed = false } = {}
    ) {
        if (isUndefined(reason)) {
            this._flushHold = { status: 'open' }
            // a stop/discard preserves the dedup key so a rotation restart's transient
            // fresh-start hold is not logged; a release clears it so a later hold re-logs
            if (!preserveLogDedup) {
                this._lastLoggedFlushHold = undefined
            }
            return
        }
        this._flushHold = { status: 'held', reason, shipsOnUnload, overflowed }
        // Inside a rotation restart, start() sets a transient fresh-start hold that
        // _rotateEpoch overwrites with the real rotation reason on its next line
        // (with this flag already cleared). Defer the log and dedup bookkeeping to that
        // authoritative call, so a held rotation logs once, under the reason that actually sticks,
        // instead of also emitting a mislabelled fresh-start line for the same epoch.
        if (this._isRestartingForSessionIdChange) {
            return
        }
        const holdKey = `${this.sessionId}:${reason}`
        if (holdKey === this._lastLoggedFlushHold) {
            return
        }
        this._lastLoggedFlushHold = holdKey
        logger.info(`holding buffer: ${reason}. nothing is uploaded until the user interacts with the page`)
    }

    // releases run on evidence someone cares about the session: a user interaction, an event
    // trigger match, or an explicit override. Scheduling instead of flushing synchronously keeps
    // the release batched on the normal cadence and re-passes _flushBuffer's gates.
    private _releaseHoldAndFlush() {
        if (!this.isStarted) {
            this._suppressNextFreshStartHold = true
        }
        if (this._flushHold.status === 'suppressing' || !this._isFlushHeld) {
            return
        }
        const wasOverflowed = this._isHeldBufferOverflowed
        if (this._flushHold.status === 'draining_held') {
            this._flushHold = { ...this._flushHold, overflowed: false, releasedWhileDraining: true }
            this._lastLoggedFlushHold = undefined
        } else {
            this._setFlushHold(undefined)
        }
        if (wasOverflowed) {
            // the overflowed hold retained its data, so the release ships it; a fresh full
            // snapshot bridges the gap between the cap and this release
            this._tryTakeFullSnapshot()
        }
        this._scheduleFlushBuffer()
    }

    discard({ discardProducerEvents = false }: { discardProducerEvents?: boolean } = {}) {
        this._stopGeneration += 1
        this._stopWaitingForNextSession()
        this._heldBufferCarriedAcrossStop = undefined
        if (
            discardProducerEvents &&
            (this._selectMaskingFn || this._instance.config.session_recording.selectMaskingFn)
        ) {
            sessionStore._remove(this._pendingBufferStorageKey)
        }
        // Synchronous discard guard: rrweb teardown can emit enough data to hit the size cap,
        // but discard must never flush it.
        this._flushHold = { status: 'suppressing' }
        if (discardProducerEvents) {
            // rrweb teardown can synchronously emit deferred stylesheet mutations.
            // Clear first so those emissions cannot flush existing data, then clear them below too.
            this._clearBuffer()
            this._stopRecordingProducers()
        }
        // rrweb can synchronously emit deferred stylesheet mutations while _teardown() stops it,
        // so clear on both sides of it: the first clear stops those emissions flushing this epoch's
        // data at the size cap, the second drops the emissions themselves. The hold is released
        // only afterwards — _teardown() clears the flush timer before it stops rrweb, so a flush
        // an unheld emission schedules outlives teardown and ships a discarded epoch.
        this._clearBuffer()
        this._teardown()
        this._clearBuffer()
        this._releaseHoldAfterStop()
        logger.info('discarded')
    }

    private _captureProcessedEvent(
        event: eventWithTime,
        eventToSend: eventWithTime | compressedEventWithTime,
        size: number,
        targetSessionId: string,
        targetWindowId: string
    ) {
        // the request encoder stringifies the whole batch, and the request queue merges every
        // queued recording chunk into one request, so buffering an event that cannot be
        // stringified would take every chunk queued alongside it down too. Drop only this event.
        if (size === UNSTRINGIFIABLE_EVENT_SIZE) {
            this._unstringifiableEventsDropped += 1
            logger.warn('could not stringify event - dropping it to keep the rest of the recording')
            return
        }

        // also covers a cross-origin child iframe recorded at the raised depth while this page sends uncompressed
        if (!('cv' in eventToSend)) {
            const capped = capUncompressedEventDepth(eventToSend)
            if (capped !== eventToSend) {
                eventToSend = capped
                size = estimateSize(capped)
            }
        }

        const properties = {
            $snapshot_bytes: size,
            $snapshot_data: eventToSend,
            $session_id: targetSessionId,
            $window_id: targetWindowId,
        }

        if (this.status === DISABLED) {
            this._clearBuffer()
            return
        }
        this._ensureFullSnapshotForSession(event, targetSessionId)

        this._captureSnapshotBuffered(properties)
    }

    // snapshot cost tracking is telemetry: an error in it must be visible in debug
    // logs, but must never break recording. Logged once per recorder lifetime so
    // the FullSnapshot hot path cannot spam the console.
    private _safeTrackFullSnapshotCost() {
        try {
            this._trackFullSnapshotCost()
        } catch (e) {
            if (!this._snapshotCostErrorLogged) {
                this._snapshotCostErrorLogged = true
                logger.error('could not track full snapshot cost', e)
            }
        }
    }

    private _trackFullSnapshotCost() {
        const cost = getRRWeb()?.getLastSnapshotCost?.()
        if (!cost || cost === this._lastSeenSnapshotCost) {
            return
        }
        this._lastSeenSnapshotCost = cost
        if (cost.durationMs >= SLOW_FULL_SNAPSHOT_THRESHOLD_MS) {
            logger.warn('full snapshot was slow, the page may have been unresponsive while it ran', {
                durationMs: Math.round(cost.durationMs),
                stylesheetMs: Math.round(cost.stylesheetMs),
                nodeCount: cost.nodeCount,
                cssRuleCount: cost.cssRuleCount,
                nonDeferrableCssRuleCount: cost.nonDeferrableCssRuleCount,
                deferredStylesheetCount: cost.deferredStylesheetCount,
            })
        }
    }

    // A session whose incrementals ship before any FullSnapshot is unplayable until the next periodic snapshot, so request one from rrweb (once per session id, to avoid loops if taking one keeps failing).
    private _ensureFullSnapshotForSession(event: eventWithTime, targetSessionId: string) {
        if (event.type === EventType.FullSnapshot) {
            this._lastFullSnapshotSessionId = targetSessionId
            return
        }

        if (event.type !== EventType.IncrementalSnapshot) {
            return
        }

        if (isUndefined(this._lastFullSnapshotSessionId) && !this._rrwebAttached) {
            // these incrementals can never be drawn, and a page with no custom events or periodic
            // snapshot timer yet would otherwise never notice that rrweb stopped recording
            this._scheduleRrwebRestartCheck()
        }

        if (
            // deliberately conservative: only heal after this recorder shipped a FullSnapshot to another session (the rotation signature), since on a fresh start rrweb's init snapshot is always ordered ahead of any incremental
            isUndefined(this._lastFullSnapshotSessionId) ||
            this._lastFullSnapshotSessionId === targetSessionId ||
            this._fullSnapshotHealAttemptedFor === targetSessionId
        ) {
            return
        }

        this._fullSnapshotHealAttemptedFor = targetSessionId
        logger.info('incremental snapshot for a session with no full snapshot - requesting one', {
            sessionId: targetSessionId,
        })
        this._tryTakeFullSnapshot()
    }

    private _finishQueuedCompressionEvent(queuedEvent: QueuedCompressionEvent) {
        if (queuedEvent.counted && queuedEvent.generation === this._compressionQueueGeneration) {
            this._queuedCompressionEvents = Math.max(0, this._queuedCompressionEvents - 1)
        }
        queuedEvent.counted = false
        this._pendingCompressionEvents = this._pendingCompressionEvents.filter((x) => x !== queuedEvent)
    }

    private _captureQueuedCompressionEvent(
        queuedEvent: QueuedCompressionEvent,
        eventToSend: eventWithTime | compressedEventWithTime,
        size: number
    ) {
        if (queuedEvent.processed || queuedEvent.generation !== this._compressionQueueGeneration) {
            return
        }

        queuedEvent.processed = true
        this._captureProcessedEvent(
            queuedEvent.event,
            eventToSend,
            size,
            queuedEvent.targetSessionId,
            queuedEvent.targetWindowId
        )
    }

    private _processQueuedCompressionEventSync(queuedEvent: QueuedCompressionEvent) {
        try {
            // an overflowed held buffer drops every event, so don't compress them on the main thread
            if (this._isFlushHeld && this._isHeldBufferOverflowed) {
                return
            }
            let eventToSend: eventWithTime | compressedEventWithTime = queuedEvent.event
            let size: number | undefined
            if (queuedEvent.compressionEnabled) {
                try {
                    ;({ event: eventToSend, size } = compressEventSync(queuedEvent.event))
                } catch (e) {
                    logger.warn('could not process queued compression event - will use uncompressed event', e)
                }
            }
            // only size the raw event when compression did not already report a size: this drain
            // runs on unload, and a discarded estimate costs a full stringify of every event
            if (isUndefined(size)) {
                size = estimateSize(queuedEvent.event)
            }
            try {
                this._captureQueuedCompressionEvent(queuedEvent, eventToSend, size)
            } catch (e) {
                // the async path swallows this too, a throw here would abort the rotation restart
                logger.warn('could not capture queued compression event', e)
            }
        } finally {
            this._finishQueuedCompressionEvent(queuedEvent)
        }
    }

    private _drainCompressionQueueSync() {
        const queuedEvents = [...this._pendingCompressionEvents]
        queuedEvents.forEach((queuedEvent) => {
            try {
                this._processQueuedCompressionEventSync(queuedEvent)
            } catch (e) {
                // this drain runs on unload: a throw here would skip the remaining
                // queued events and the final flush, truncating the recording
                logger.warn('could not drain queued compression event', e)
            }
        })
    }

    private _enqueueCompression(
        event: eventWithTime,
        compressionEnabled: boolean,
        targetSessionId: string,
        targetWindowId: string
    ) {
        const queuedEvent: QueuedCompressionEvent = {
            event,
            compressionEnabled,
            targetSessionId,
            targetWindowId,
            generation: this._compressionQueueGeneration,
            processed: false,
            counted: true,
        }
        this._pendingCompressionEvents.push(queuedEvent)
        this._queuedCompressionEvents += 1

        const processEvent = async () => {
            try {
                if (queuedEvent.processed) {
                    return
                }

                let eventToSend: eventWithTime | compressedEventWithTime
                let size: number
                try {
                    const result = compressionEnabled
                        ? shouldUseNativeAsyncSessionRecordingGzip(event)
                            ? await compressEventAsync(event)
                            : compressEventSync(event)
                        : { event, size: estimateSize(event) }
                    eventToSend = result.event
                    size = result.size
                } catch (e) {
                    // a compression failure must never reject the queue promise chain, since the
                    // rejection would surface as an unhandled rejection and drop the event
                    logger.warn('could not process queued compression event - will use uncompressed event', e)
                    eventToSend = event
                    size = estimateSize(event)
                }

                this._captureQueuedCompressionEvent(queuedEvent, eventToSend, size)
            } finally {
                this._finishQueuedCompressionEvent(queuedEvent)
            }
        }

        this._compressionQueue = this._compressionQueue
            ? this._compressionQueue.catch(() => undefined).then(processEvent)
            : processEvent()
    }

    private _storedOptOutAt(): number | undefined {
        // a core older than this recorder does not store the time
        const at = this._instance.consent?.optedOutAt?.()
        return isNumber(at) ? at : undefined
    }

    // Says whether the visitor is opted out now, and marks the recording as interrupted when they
    // are, or when the stored time of the last opt-out changed: another tab can opt out and back in
    // between two checks. The time is only compared for a change, never for order, because the clock
    // can be set back; a time from before this recorder existed is a stale value coming back.
    private _checkOptOut(): boolean {
        const optedOut = this._instance.has_opted_out_capturing()
        const at = this._storedOptOutAt()
        if (at !== this._handledOptOutAt) {
            this._handledOptOutAt = at
            if (!isUndefined(at) && at >= this._createdAt) {
                this._optedOutWhileRecording = true
            }
        }
        if (optedOut) {
            this._optedOutWhileRecording = true
        }
        return optedOut
    }

    // rrweb stamps an event when it emits it, but a pointer batch and a network record carry
    // earlier times of their own. Says whether the event must be dropped for holding data from
    // before the given time; network records from before it are removed from an event that stays
    private _hasDataFrom(rawEvent: eventWithTime, before: number): boolean {
        const data = rawEvent?.data as any
        if (rawEvent?.type === EventType.Plugin && data?.plugin === NETWORK_PLUGIN_NAME) {
            const requests: { timestamp?: number }[] = data.payload?.requests
            if (!isArray(requests)) {
                return true
            }
            // a record without a start time cannot be placed, so it goes too
            data.payload.requests = requests.filter(
                (request) => isNumber(request?.timestamp) && request.timestamp >= before
            )
            return data.payload.requests.length === 0
        }
        if (rawEvent?.type !== EventType.IncrementalSnapshot || BATCHED_POSITION_SOURCES.indexOf(data?.source) === -1) {
            return false
        }
        const positions: { timeOffset?: number }[] = data?.positions ?? []
        return positions.some((position) => rawEvent.timestamp + (position?.timeOffset ?? 0) < before)
    }

    onRRwebEmit(rawEvent: eventWithTime, nonInteractive?: boolean) {
        // late event after sessionManager teardown (e.g. cookieless opt-out) — _sessionManager would throw
        if (!this._instance.sessionManager) {
            return
        }

        // events reaching a recorder that does not own rrweb came from observers it did not start,
        // which apply another instance's masking
        if (rrwebOwnedByOther(this)) {
            return
        }

        // The core stops the recorder on an opt-out, but cores released before it did not, and an
        // opt-out in another tab reaches this one only through the shared consent store. An event seen
        // while opted out is dropped before it is buffered or compressed. Anything already buffered or
        // compressing passed this check before the opt-out, so it stays, and _flushBuffer holds it.
        if (this._checkOptOut()) {
            return
        }
        if (this._optedOutWhileRecording) {
            if (rawEvent?.type === EventType.FullSnapshot) {
                // any full snapshot resumes the recording, whether this branch asked for it or a scheduled one
                this._optedOutWhileRecording = false
                this._resumedAfterOptOutAt = rawEvent.timestamp
            } else if (!this.isStarted) {
                // a late event from a stopped recorder; the next start resumes the recording
                if (!this._rrwebStartInProgress) {
                    return
                }
            } else if (rawEvent?.type !== EventType.Meta) {
                // the player never saw the DOM changes made while opted out, so resume from a full snapshot;
                // events stay dropped until one is taken. Earlier failed attempts are queued for retry,
                // and once this one succeeds they would only take more snapshots
                this._queuedRRWebEvents = []
                this._tryTakeFullSnapshot()
                // the snapshot's own FullSnapshot event clears the flag; rrweb can return without one
                if (this._optedOutWhileRecording) {
                    return
                }
                // an interaction still counts as one, so a recording held for it is released. Pointer
                // and touch moves are batched and can hold positions from while opted out, so they don't
                if (
                    !this._isInteractiveEvent(rawEvent, nonInteractive) ||
                    BATCHED_POSITION_SOURCES.indexOf((rawEvent.data as any)?.source) !== -1
                ) {
                    return
                }
            }
        } else if (
            !isUndefined(this._resumedAfterOptOutAt) &&
            this._hasDataFrom(rawEvent, this._resumedAfterOptOutAt)
        ) {
            // a pointer batch or a network record that arrives after the resume can still hold
            // data from while opted out
            return
        }

        this._processQueuedEvents()

        if (!rawEvent || !isObject(rawEvent)) {
            return
        }

        if (rawEvent.type === EventType.Meta) {
            const href = this._maskReplayUrl(rawEvent.data.href)
            this._lastHref = href
            if (!href) {
                return
            }
            rawEvent.data.href = href
        } else {
            this._pageViewFallBack()
        }

        // Check if the URL matches any trigger patterns - delegate to strategy
        this._strategy?.checkUrlTriggers(
            this.sessionId,
            () => this._pauseRecording(),
            () => this._resumeRecording(),
            (triggerType, matchDetail) => this._activateTrigger(triggerType, matchDetail)
        )

        // always have to check if the URL is blocked really early,
        // or you risk getting stuck in a loop
        if (this._urlTriggerMatching.urlBlocked && !isRecordingPausedEvent(rawEvent)) {
            return
        }

        // we're processing a full snapshot, so we should reset the timer
        if (rawEvent.type === EventType.FullSnapshot) {
            // the FullSnapshot event is emitted partway through rrweb's takeFullSnapshot,
            // whose cost window only closes after the post-snapshot buffer drain and
            // adoptedStyleSheets work; the sync read below picks up any snapshot we have
            // not seen yet, and the microtask (which runs as soon as the synchronous
            // snapshot task finishes, before any newer snapshot can replace the globals)
            // picks up the one in progress right now
            this._safeTrackFullSnapshotCost()
            Promise.resolve().then(() => this._safeTrackFullSnapshotCost())

            this._scheduleFullSnapshot()
            // Full snapshots reset rrweb's node IDs, so clear any logged node tracking
            this._mutationThrottler?.reset()

            // Track the timestamp of the first full snapshot for this session
            // This helps us detect session rotation issues where incremental snapshots
            // are sent before the full snapshot
            this._instance.persistence?.register_once(
                {
                    [SESSION_RECORDING_FIRST_FULL_SNAPSHOT_TIMESTAMP]: rawEvent.timestamp,
                },
                undefined
            )
        }

        // Clear the buffer if waiting for a trigger and only keep data from after the current full snapshot
        const jsonLdRemovedFromPendingBuffer =
            rawEvent.type === EventType.FullSnapshot && this._strategy?.hasPendingTriggers(this.sessionId)
        if (jsonLdRemovedFromPendingBuffer) {
            this._clearBufferBeforeMostRecentMeta()
        }

        const throttledEvent = this._mutationThrottler ? this._mutationThrottler.throttleMutations(rawEvent) : rawEvent

        if (!throttledEvent) {
            // when awake, a throttled attribute's later updates get through once the bucket
            // refills; while idle those are dropped too, so only the wake heal restores them
            if (this._isIdle === true) {
                this._eventsDroppedWhileIdle++
            }
            return
        }

        // TODO: Re-add ensureMaxMessageSize once we are confident in it
        const event = truncateLargeConsoleLogs(throttledEvent)

        // Session lifecycle events ($session_ending, $session_starting, sessionIdle) carry their
        // target session ID in the payload. We must extract this BEFORE _updateWindowAndSessionIds
        // runs, because that method triggers checkAndGetSessionAndWindowId() which would update
        // this._sessionId. This is critical for $session_ending which must go to the OLD session,
        // not the new one, and for $session_starting which must go to the NEW session.
        const sessionEndingPayload = getSessionEndingPayload(event)
        const sessionStartingPayload = getSessionStartingPayload(event)
        const sessionIdlePayload = getSessionIdlePayload(event)

        if (sessionEndingPayload || sessionStartingPayload) {
            // Backdate $session_ending to the old session's real end so a late-detected idle
            // period doesn't artificially extend it. $session_starting must NOT be backdated:
            // it ships to the NEW session, and stamping it with the old session's last activity
            // drags the new recording's start back by the whole idle gap
            if (sessionEndingPayload?.lastActivityTimestamp) {
                event.timestamp = sessionEndingPayload.lastActivityTimestamp
            }
        } else if (!sessionIdlePayload?.sessionId) {
            // sessionIdle markers with a pinned session id skip the session check: they are only
            // emitted from inside _updateWindowAndSessionIds, whose caller runs the check itself
            // right after, and running it here first can adopt a pending rotation before the
            // marker is captured — attributing a marker backdated by the idle gap to the new
            // session, which drags the new recording's start back and makes its prefix unplayable
            this._updateWindowAndSessionIds(event, nonInteractive)
        }

        // Route lifecycle events using their payload IDs:
        // - $session_ending uses currentSessionId (the old session it's ending)
        // - $session_starting uses nextSessionId (the new session it's starting)
        // - sessionIdle uses the session that went idle (backdated markers must not follow a rotation)
        // - All other events use the current session ID
        const targetSessionId =
            sessionEndingPayload?.currentSessionId ??
            sessionStartingPayload?.nextSessionId ??
            sessionIdlePayload?.sessionId ??
            this._sessionId
        const targetWindowId =
            sessionEndingPayload?.currentWindowId ??
            sessionStartingPayload?.nextWindowId ??
            sessionIdlePayload?.windowId ??
            this._windowId

        // When in an idle state we keep recording but don't capture the events,
        // we don't want to return early if idle is 'unknown'
        if (this._isIdle === true && !isAllowedWhenIdle(event)) {
            if (isMirrorDesyncingWhenDropped(event)) {
                this._eventsDroppedWhileIdle++
            }
            return
        }

        if (event.type === EventType.FullSnapshot) {
            // this snapshot re-syncs the player's mirror, so idle-era drops are healed
            this._eventsDroppedWhileIdle = 0
        }

        if (sessionIdlePayload) {
            // session idle events have a timestamp when rrweb sees them
            // which can artificially lengthen a session
            // we know when we detected it based on the payload and can correct the timestamp
            event.timestamp = sessionIdlePayload.lastActivityTimestamp + sessionIdlePayload.threshold
        }

        const jsonLdCaptureWasReady = this._jsonLdCaptureReady
        this._jsonLdCaptureReady = true
        if (jsonLdRemovedFromPendingBuffer) {
            this._scheduleJsonLdScan(true)
        } else if (!jsonLdCaptureWasReady) {
            this._scheduleJsonLdScan()
        }

        const compressionEnabled = this._instance.config.session_recording.compress_events ?? true

        if (event.type === EventType.Custom && event.data.tag === JSON_LD_EVENT_TAG) {
            let href: string | undefined
            try {
                href = window ? this._maskReplayUrl(window.location.href) : undefined
            } catch {
                // A masking callback failure must not expose the original URL or interrupt recording.
            }
            event.data.href = href
        }

        if (
            this._queuedCompressionEvents > 0 ||
            (compressionEnabled && shouldUseNativeAsyncSessionRecordingGzip(event))
        ) {
            this._enqueueCompression(event, compressionEnabled, targetSessionId, targetWindowId)
            return
        }

        const { event: eventToSend, size } = compressionEnabled
            ? compressEventSync(event)
            : { event, size: estimateSize(event) }
        this._captureProcessedEvent(event, eventToSend, size, targetSessionId, targetWindowId)
    }

    get status(): SessionRecordingStatus {
        if (!this._strategy) {
            return DISABLED
        }

        const context: RecordingStrategyContext = {
            instance: this._instance,
            sessionId: this.sessionId,
            isSampled: this._isSampled,
            rrwebError: this._rrwebError,
            urlTriggerMatching: this._urlTriggerMatching,
            eventTriggerMatching: this._eventTriggerMatching,
            linkedFlagMatching: this._linkedFlagMatching,
            remoteConfig: this._remoteConfig,
        }

        return this._strategy.getStatus(context)
    }

    log(message: string, level: 'log' | 'warn' | 'error' = 'log') {
        this._instance.sessionRecording?.onRRwebEmit({
            type: 6,
            data: {
                plugin: 'rrweb/console@1',
                payload: {
                    level,
                    trace: [],
                    // Even though it is a string, we stringify it as that's what rrweb expects
                    payload: [JSON.stringify(message)],
                },
            },
            timestamp: Date.now(),
        })
    }

    public overrideLinkedFlag() {
        this._linkedFlagMatching.linkedFlagSeen = true
        this._tryTakeFullSnapshot()
        this._releaseHoldAndFlush()
        this._reportStarted('linked_flag_overridden')
    }

    /**
     * this ignores the sampling config and (if other conditions are met) causes capture to start
     *
     * It is not usual to call this directly,
     * instead call `posthog.startSessionRecording({sampling: true})`
     * */
    public overrideSampling() {
        this._instance.persistence?.register({
            // short-circuits the `makeSamplingDecision` function in the session recording module
            [SESSION_RECORDING_IS_SAMPLED]: this.sessionId,
            [SESSION_RECORDING_SAMPLE_RATE]: null,
        })
        this._tryTakeFullSnapshot()
        this._releaseHoldAndFlush()
        this._reportStarted('sampling_overridden')
    }

    /**
     * this ignores the URL/Event trigger config and (if other conditions are met) causes capture to start
     *
     * It is not usual to call this directly,
     * instead call `posthog.startSessionRecording({trigger: 'url' | 'event'})`
     * */
    public overrideTrigger(triggerType: TriggerType) {
        this._activateTrigger(triggerType)
        // unlike an organic URL trigger match, an explicit override releases the hold for both trigger types
        this._releaseHoldAndFlush()
    }

    private _currentMaskedHostname(): string | undefined {
        try {
            const href = window?.location?.href
            if (!href) {
                return undefined
            }
            const maskedUrl = this._maskReplayUrl(href)
            if (!maskedUrl) {
                return undefined
            }
            // not convertToURL: it resolves invalid input (e.g. a masking fn returning "REDACTED")
            // against the current page and would return the real hostname we're trying to mask.
            // new URL throws instead, so bad input falls through to the catch and we omit the property.
            // oxlint-disable-next-line compat/compat
            return new URL(maskedUrl).hostname || undefined
        } catch {
            return undefined
        }
    }

    private _clearFlushBufferTimer() {
        if (this._flushBufferTimer) {
            clearTimeout(this._flushBufferTimer)
            this._flushBufferTimer = undefined
        }
    }

    private _scheduleFlushBuffer() {
        if (!this._flushBufferTimer) {
            this._flushBufferTimer = setTimeout(() => {
                this._flushBuffer()
            }, RECORDING_BUFFER_TIMEOUT)
        }
    }

    // Custom events are lifecycle markers (sessionIdle, $session_id_change, ...). A buffer holding
    // nothing else has no content to render, so shipping it as a session's first block opens a
    // recording that bills the customer and plays back as nothing. Once the session has a
    // FullSnapshot, later marker-only blocks append to real content and are fine.
    // $session_starting and $session_ending are exempt: they only exist in this stream, and
    // dropping them would break the linking chain through a session that recorded nothing.
    private _wouldOpenRecordingWithMarkersOnly(): boolean {
        if (this._lastFullSnapshotSessionId === this._buffer.sessionId || this._buffer.data.length === 0) {
            return false
        }
        return this._buffer.data.every(
            (event) =>
                event?.type === EventType.Custom && !isSessionEndingEvent(event) && !isSessionStartingEvent(event)
        )
    }

    /**
     * Names the trigger conditions that are keeping the session in BUFFERING, so diagnostics can
     * identify which leg failed instead of only reporting an unexplained "buffering". A URL trigger
     * that never matches under the default AND matching otherwise looks like a session that is about
     * to record.
     */
    private _describePendingTriggerConditions(): string[] {
        return this._strategy?.getPendingTriggerConditions(this.sessionId) ?? []
    }

    private _lastLoggedBufferingReason: string | undefined

    private _maybeLogBufferingReason(status: SessionRecordingStatus): void {
        if (status !== BUFFERING) {
            if (!isUndefined(this._lastLoggedBufferingReason)) {
                this._instance.register_for_session({ [SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS]: [] })
            }
            this._lastLoggedBufferingReason = undefined
            return
        }
        const pending = this._describePendingTriggerConditions()
        if (pending.length === 0) {
            if (!isUndefined(this._lastLoggedBufferingReason)) {
                this._instance.register_for_session({ [SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS]: [] })
            }
            this._lastLoggedBufferingReason = undefined
            return
        }
        const reason = pending.join(', ')
        const reasonKey = `${this.sessionId}:${reason}`
        // only report on change so the flush cadence doesn't repeat diagnostics while buffering
        if (reasonKey === this._lastLoggedBufferingReason) {
            return
        }
        this._lastLoggedBufferingReason = reasonKey
        this._instance.register_for_session({ [SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS]: pending })
        logger.info(`buffering: ${reason}`)
    }

    private _canParkPendingBuffer(): boolean {
        // the same three conditions the sessionid manager applies to the window id, so an opt-out
        // that stops one from writing stops the other
        return (
            this._instance.config.persistence !== 'memory' &&
            this._instance.persistence?._disabled !== true &&
            sessionStore._is_supported()
        )
    }

    /**
     * Parks the buffer for the next page in this tab. A timing gate holds the buffer for a retry
     * that an unloading page never runs, so without this the snapshots die with the page and the
     * recording opens partway through the session.
     */
    private _parkBufferForNextPage(): void {
        // Callback identity and captured closure state cannot be verified on the next page.
        if (this._selectMaskingFn || this._instance.config.session_recording.selectMaskingFn) {
            return
        }
        if (
            this._buffer.data.length === 0 ||
            this._buffer.size === this._lastParkedBufferSize ||
            this._buffer.size > RECORDING_MAX_EVENT_SIZE ||
            !this._canParkPendingBuffer()
        ) {
            return
        }
        this._lastParkedBufferSize = this._buffer.size
        sessionStore._set(this._pendingBufferStorageKey, this._buffer)
    }

    private _restorePendingBuffer(): void {
        if (this._pendingBufferRestored || !this._canParkPendingBuffer()) {
            return
        }
        this._pendingBufferRestored = true

        const parked = sessionStore._parse(this._pendingBufferStorageKey)
        sessionStore._remove(this._pendingBufferStorageKey)

        if (
            this._instance.config.session_recording.selectMaskingFn ||
            !isObject(parked) ||
            !isArray(parked.data) ||
            parked.data.length === 0 ||
            !isArray(parked.sizes) ||
            parked.sizes.length !== parked.data.length ||
            !isNumber(parked.size)
        ) {
            return
        }
        // same epoch, same tab only: a rotation or a duplicated tab (which copies sessionStorage)
        // must not replay another epoch's snapshots
        if (parked.sessionId !== this._sessionId || parked.windowId !== this._windowId) {
            return
        }
        if (this._buffer.data.length > 0) {
            return
        }

        this._buffer = parked as SnapshotBuffer
    }

    private _flushBuffer(isUnloading: boolean = false): SnapshotBuffer {
        // cleared before the re-entrant reads below, so a flush they schedule survives this call
        this._clearFlushBufferTimer()

        // hold the buffer rather than ship a billable recording for an epoch nobody touched
        if (this._isFlushHeld) {
            return this._buffer
        }

        // what the buffer holds was recorded before the opt-out; capture would drop it now, so keep
        // it until consent returns. It is not parked on unload: the next page could restore it under
        // different masking
        if (this._instance.has_opted_out_capturing()) {
            return this._buffer
        }

        // keep the markers rather than open a recording with them: the next capture schedules another
        // flush, so they ship alongside the content that follows, and go with the page if none does
        if (this._wouldOpenRecordingWithMarkersOnly()) {
            // unplayable either way, so a flush that finds them past the cap drops them rather than
            // holding them. Only a flush checks this, so it bounds the common case, not every case
            if (this._buffer.size > RECORDING_MAX_EVENT_SIZE) {
                return this._clearBuffer()
            }
            if (isUnloading) {
                this._parkBufferForNextPage()
            }
            return this._buffer
        }

        // the reads below consult the session manager, which can synchronously adopt a pending
        // session rotation and re-enter this recorder, swapping this._buffer for the new epoch's;
        // that pass flushes or holds it itself, so ship only the buffer these checks validated
        const validatedBuffer = this._buffer

        // never flush while a sampling decision is missing (e.g. wiped by posthog.reset()) — an
        // undecided session reads as ACTIVE and would leak a batch it then decides not to record
        this._strategy?.ensureSamplingDecision(this.sessionId)

        const isBelowMinimumDuration = this._isBelowMinimumDuration()
        const status = this.status

        // run on every flush, not just the buffering branch: when the session goes active this
        // clears the saved reason, so a later session that buffers for the same condition still logs
        this._maybeLogBufferingReason(status)

        if (status === BUFFERING || status === PAUSED || status === DISABLED || isBelowMinimumDuration) {
            // ACTIVE or SAMPLED here means the minimum duration is the only gate left: both are
            // shippable statuses that only reach this branch through isBelowMinimumDuration. Shipping
            // past it would open a recording the customer configured away, so park it instead: it
            // ships from the next page once the session is long enough, and dies with the tab if it
            // ended here
            if (isUnloading && (status === ACTIVE || status === SAMPLED)) {
                this._parkBufferForNextPage()
            }
            this._scheduleFlushBuffer()
            return this._buffer
        }

        if (this._buffer !== validatedBuffer) {
            return this._buffer
        }

        if (validatedBuffer.data.length > 0) {
            const snapshotHostname = this._currentMaskedHostname()
            const snapshotEvents = splitBuffer(validatedBuffer)
            snapshotEvents.forEach((snapshotBuffer) => {
                try {
                    this._flushedSizeTracker?.trackSize(snapshotBuffer.sessionId, snapshotBuffer.size)
                    this._captureSnapshot({
                        $snapshot_bytes: snapshotBuffer.size,
                        $snapshot_data: snapshotBuffer.data,
                        $session_id: snapshotBuffer.sessionId,
                        $window_id: snapshotBuffer.windowId,
                        $lib: Config.LIB_NAME,
                        $lib_version: Config.LIB_VERSION,
                        $snapshot_host: snapshotHostname,
                        ...(this._throttledMutationsDropped > 0
                            ? { $sdk_debug_replay_throttled_mutations_dropped: this._throttledMutationsDropped }
                            : {}),
                        ...(this._oversizedMutationsDropped > 0
                            ? { $sdk_debug_replay_oversized_mutations_dropped: this._oversizedMutationsDropped }
                            : {}),
                        ...(this._oversizedMutationBytesDropped > 0
                            ? {
                                  $sdk_debug_replay_oversized_mutation_bytes_dropped:
                                      this._oversizedMutationBytesDropped,
                              }
                            : {}),
                        ...(this._unstringifiableEventsDropped > 0
                            ? { $sdk_debug_replay_unstringifiable_events_dropped: this._unstringifiableEventsDropped }
                            : {}),
                    })
                } catch (e) {
                    // one chunk that cannot be captured must not drop the chunks after it
                    logger.warn('could not capture snapshot chunk - skipping it', e)
                }
            })

            // A cancelled beforeunload or a later pagehide flush can ship a previously parked buffer.
            if (!isUndefined(this._lastParkedBufferSize)) {
                sessionStore._remove(this._pendingBufferStorageKey)
                this._lastParkedBufferSize = undefined
            }

            // Notify strategy that initial flush is complete (performance optimization)
            this._strategy?.onFlushComplete()
        }

        // buffer is empty, we clear it in case the session id has changed
        return this._clearBuffer()
    }

    private _hasPassedMinimumDuration = (): boolean => {
        const persistedSessionId = this._instance.persistence?.props[SESSION_RECORDING_PAST_MINIMUM_DURATION]
        return persistedSessionId === this._sessionId
    }

    private _getBufferDuration = (): number | null => {
        if (this._buffer.data.length === 0) {
            return null
        }

        const firstTimestamp = this._buffer.data[0]?.timestamp
        const lastTimestamp = this._buffer.data[this._buffer.data.length - 1]?.timestamp

        if (!isNumber(firstTimestamp) || !isNumber(lastTimestamp)) {
            return null
        }

        return lastTimestamp - firstTimestamp
    }

    private _isBelowMinimumDuration = (): boolean => {
        const minimumDuration = this._minimumDuration
        if (!isNumber(minimumDuration)) {
            return false
        }

        const strictMode = this._instance.config.session_recording?.strictMinimumDuration ?? false

        if (!strictMode) {
            const sessionDuration = this._sessionDuration
            const isPositiveSessionDuration = isNumber(sessionDuration) && sessionDuration >= 0
            return isPositiveSessionDuration && sessionDuration < minimumDuration
        }

        if (this._hasPassedMinimumDuration()) {
            return false
        }

        const bufferDuration = this._getBufferDuration()
        if (isNull(bufferDuration)) {
            return true
        }

        if (bufferDuration >= minimumDuration) {
            this._instance.persistence?.register({
                [SESSION_RECORDING_PAST_MINIMUM_DURATION]: this._sessionId,
            })
            return false
        }

        return true
    }

    private _captureSnapshotBuffered(properties: Properties) {
        const additionalBytes = 2 + (this._buffer?.data.length || 0) // 2 bytes for the array brackets and 1 byte for each comma

        // Extract target session ID from properties to ensure we flush when session changes
        // This is critical for lifecycle events ($session_ending, $session_starting) which may
        // have different target session IDs than this._sessionId
        const targetSessionId = properties.$session_id as string

        // A session-id mismatch must flush and rebind even while idle, or an idle rotation appends the new session's Meta and FullSnapshot to the old session's buffer and ships them under the old session id.
        const sessionChanged = this._buffer.sessionId !== targetSessionId

        if (
            sessionChanged ||
            // we never want to flush a healthy same-session buffer while confirmed idle, but
            // 'unknown' still captures so its buffer must respect the size cap or it grows unbounded
            (this._isIdle !== true &&
                !this._isFlushHeld &&
                this._buffer.size + properties.$snapshot_bytes + additionalBytes > RECORDING_MAX_EVENT_SIZE)
        ) {
            const sessionBeforeFlush = this._sessionId
            this._buffer = this._flushBuffer()
            // a rotation adopted re-entrantly during that flush owns this._buffer now; clearing it
            // or relabeling it with this event's pre-rotation ids would mis-attribute the new
            // epoch, so drop the stale event instead
            if (this._sessionId !== sessionBeforeFlush) {
                return
            }
            // A suppressed flush (e.g. buffering, paused, held, below minimum duration) returns the buffer un-drained, and relabeling the prior session's events would mis-attribute them, so discard them instead.
            if (sessionChanged && this._buffer.data.length > 0) {
                this._buffer = this._clearBuffer()
            }
            // After flushing, update buffer to use the new target session/window IDs
            this._buffer.sessionId = targetSessionId
            this._buffer.windowId = properties.$window_id as string
        }

        // a held buffer can't ship at the cap, so bound memory instead: stop collecting but
        // keep what is held, so a release still ships the epoch from its start; the release
        // takes a fresh full snapshot to bridge the gap between cap and interaction
        if (
            this._isFlushHeld &&
            (this._isHeldBufferOverflowed ||
                this._buffer.size + properties.$snapshot_bytes + additionalBytes > RECORDING_MAX_EVENT_SIZE)
        ) {
            if (this._flushHold.status === 'held' || this._flushHold.status === 'draining_held') {
                this._flushHold = { ...this._flushHold, overflowed: true }
            }
            return
        }

        this._buffer.size += properties.$snapshot_bytes
        this._buffer.data.push(properties.$snapshot_data)
        this._buffer.sizes.push(properties.$snapshot_bytes)

        // Schedule the flush unless confirmed idle or held — a held epoch can't ship anyway
        // (scheduling would just churn a no-op timer every cycle) and every release path
        // schedules its own flush.
        if (this._isIdle !== true && !this._isFlushHeld) {
            this._scheduleFlushBuffer()
        }
    }

    private _captureSnapshot(properties: Properties) {
        // :TRICKY: Make sure we batch these requests, use a custom endpoint and don't truncate the strings.
        this._instance.capture('$snapshot', properties, {
            _url: this._instance.requestRouter.endpointFor('api', this._endpoint),
            _noTruncate: true,
            _batchKey: SESSION_RECORDING_BATCH_KEY,
            skip_client_rate_limiting: true,
        })
    }

    private get _sessionDuration(): number | null {
        const mostRecentSnapshot = this._buffer?.data[this._buffer?.data.length - 1]
        // During rotation the manager already owns the new session, but stop() must
        // evaluate the old buffer before start() adopts the new session's start time.
        return mostRecentSnapshot ? mostRecentSnapshot.timestamp - this._sessionStartTimestamp : null
    }

    private _clearBufferBeforeMostRecentMeta(): SnapshotBuffer {
        if (!this._buffer || this._buffer.data.length === 0) {
            return this._clearBuffer()
        }

        // Find the last meta event index by iterating backwards
        let lastMetaIndex = -1
        for (let i = this._buffer.data.length - 1; i >= 0; i--) {
            if (this._buffer.data[i].type === EventType.Meta) {
                lastMetaIndex = i
                break
            }
        }
        if (lastMetaIndex >= 0) {
            this._buffer.data = this._buffer.data.slice(lastMetaIndex)
            this._buffer.sizes = this._buffer.sizes.slice(lastMetaIndex)
            this._buffer.size = this._buffer.sizes.reduce((a, b) => a + b, 0)
            return this._buffer
        } else {
            return this._clearBuffer()
        }
    }

    private _clearBuffer(): SnapshotBuffer {
        this._buffer = {
            size: 0,
            data: [],
            sizes: [],
            sessionId: this._sessionId,
            windowId: this._windowId,
        }
        return this._buffer
    }

    private _onBeforeUnload = (): void => {
        // If still buffering (waiting for triggers), discard the buffer
        if (this.status === BUFFERING) {
            this._clearBuffer()
            return
        }

        // a clean unload releases a fresh-start hold for passive visits (reading, video),
        // but only if the document was ever visible. Rotation-born holds stay held. An
        // overflowed hold takes its recovery snapshot here, not in _releaseHoldAndFlush:
        // that path early-returns once the hold is cleared, so a cancelled navigation
        // would never heal the gap between cap and the resumed recording.
        const hold = this._flushHold
        if (
            (hold.status === 'held' || hold.status === 'draining_held') &&
            hold.shipsOnUnload &&
            this._documentWasEverVisible
        ) {
            if (hold.status === 'draining_held') {
                // a deferred stop is still draining the held epoch: release it the way an override
                // does, keeping its metadata for the drain
                this._flushHold = { ...hold, overflowed: false, releasedWhileDraining: true }
            } else {
                this._setFlushHold(undefined)
                if (hold.overflowed) {
                    this._tryTakeFullSnapshot()
                }
            }
        }

        // beforeunload cannot wait for async CompressionStream work. Synchronously
        // compress any queued events so sendBeacon can include them in this flush.
        this._drainCompressionQueueSync()
        this._flushBuffer(true)
    }

    // pagehide fires after beforeunload, i.e. after the flush above has emptied the
    // buffer - but also after rrweb's own pagehide listener has synchronously emitted
    // any remaining deferred stylesheet mutations. Repeat the drain+flush so those
    // events ship instead of dying in a buffer nothing will ever flush again.
    private _onPageHide = (): void => {
        this._onBeforeUnload()
    }

    // notes an opt-out from another tab when it happens, without waiting for the next event
    private _onStorage = (): void => {
        this._checkOptOut()
    }

    private _onOffline = (): void => {
        this._tryAddCustomEvent('browser offline', {})
    }

    private _onOnline = (): void => {
        this._tryAddCustomEvent('browser online', {})
    }

    private _onVisibilityChange = (): void => {
        if (document?.visibilityState) {
            if (document.visibilityState === 'visible') {
                this._documentWasEverVisible = true
            }
            // A hidden-page marker must not restart recording after logout. Older SDK cores
            // can load this recorder without exposing the non-mutating session lookup.
            const manager = this._instance.sessionManager
            if (
                document.visibilityState === 'hidden' &&
                manager?.peekSessionAndWindowId &&
                !manager.peekSessionAndWindowId()
            ) {
                return
            }
            const label = 'window ' + document.visibilityState
            this._tryAddCustomEvent(label, {})
        }
    }

    private _reportStarted(startReason: SessionStartReason, tagPayload?: Record<string, any>) {
        this._instance.register_for_session({
            [SESSION_RECORDING_START_REASON]: startReason,
        })
        logger.info(startReason.replace('_', ' '), tagPayload)
        if (startReason !== 'session_id_changed') {
            this._tryAddCustomEvent('$recording_started', {
                reason: startReason,
                ...tagPayload,
            })
        }
    }

    private _isInteractiveEvent(event: eventWithTime, nonInteractive?: boolean) {
        if (nonInteractive) {
            return false
        }
        // apps the visitor drives without DOM input (voice, for example) report activity through
        // markUserActivity, which arrives here as this marker and takes the same path as a click.
        // The tag alone is not enough: rrweb also emits here the custom events a recorded iframe
        // relays and the ones another PostHog instance on the page adds, so only the marker this
        // recorder was handed counts
        if (event.type === EventType.Custom) {
            const payload = event.data?.payload
            return (
                event.data?.tag === USER_ACTIVITY_EVENT_TAG &&
                isObject(payload) &&
                this._activityMarkPayloads.has(payload)
            )
        }
        return (
            event.type === INCREMENTAL_SNAPSHOT_EVENT_TYPE &&
            ACTIVE_SOURCES.indexOf(event.data?.source as IncrementalSource) !== -1
        )
    }

    private _updateWindowAndSessionIds(event: eventWithTime, nonInteractive?: boolean) {
        if (this._isHandlingSessionIdChange) {
            return
        }

        // Some recording events are triggered by non-user events (e.g. "X minutes ago" text updating on the screen).
        // We don't want to extend the session or trigger a new session in these cases. These events are designated by event
        // type -> incremental update, and source -> mutation.

        const isUserInteraction = this._isInteractiveEvent(event, nonInteractive)

        if (!isUserInteraction && this._isIdle !== true) {
            // We check if the lastActivityTimestamp is old enough to go idle
            const timeSinceLastActivity = event.timestamp - this._lastActivityTimestamp
            if (timeSinceLastActivity > this._sessionIdleThresholdMilliseconds) {
                // we mark as idle right away,
                // or else we get multiple idle events
                // if there are lots of non-user activity events being emitted
                this._isIdle = true

                // don't take full snapshots while idle
                clearInterval(this._fullSnapshotTimer)

                this._tryAddCustomEvent('sessionIdle', {
                    eventTimestamp: event.timestamp,
                    lastActivityTimestamp: this._lastActivityTimestamp,
                    threshold: this._sessionIdleThresholdMilliseconds,
                    bufferLength: this._buffer.data.length,
                    bufferSize: this._buffer.size,
                    // pin the marker to the session that actually went idle: it is restamped to
                    // lastActivityTimestamp + threshold, and if a pending rotation is adopted
                    // before it is captured (e.g. waking from a long-suspended tab), routing it
                    // by the live session id would backdate the rotation-born session's start
                    // by the whole idle gap
                    sessionId: this._sessionId,
                    windowId: this._windowId,
                })

                // proactively flush the buffer in case the session is idle for a long time
                this._flushBuffer()
            }
        }

        // Check before updating activity: rotation synchronously emits $session_ending,
        // which must use the old session's last activity, not the waking interaction.
        // Read-only checks still enforce the 24-hour cap in every idle state.
        const { windowId, sessionId } = this._sessionManager.checkAndGetSessionAndWindowId(
            !isUserInteraction,
            event.timestamp
        )

        const isStarting = !!this._rrwebStartInProgress && !this._rrwebStartInProgress.stopRequested
        if (!this.isStarted && !isStarting) {
            return
        }

        let returningFromIdle = false
        if (isUserInteraction) {
            this._lastActivityTimestamp = event.timestamp
            if (this._isIdle) {
                const idleWasUnknown = this._isIdle === 'unknown'
                // Remove the idle state
                this._isIdle = false
                // if the idle state was unknown, we don't want to add an event, since we're just in bootup
                // whereas if it was true, we know we've been idle for a while, and we can mark ourselves as returning from idle
                if (!idleWasUnknown) {
                    this._tryAddCustomEvent('sessionNoLongerIdle', {
                        reason: 'user activity',
                        type: event.type,
                    })
                    returningFromIdle = true
                }
            }
        }

        const sessionIdChanged = this._sessionId !== sessionId
        const windowIdChanged = this._windowId !== windowId

        this._windowId = windowId
        this._sessionId = sessionId

        if (sessionIdChanged || windowIdChanged) {
            this._rotateEpoch(sessionIdChanged)
        } else {
            if (isUserInteraction) {
                // first interaction within a held session ships the buffer, playable from t=0
                this._releaseHoldAndFlush()
            }
            if (returningFromIdle) {
                // a trigger-pending buffer ships on activation, so it needs the heal as
                // much as a live recording; only sampled-out and disabled states skip it
                const bufferCanShip =
                    ['sampled', 'active'].includes(this.status) || this._strategy?.hasPendingTriggers(this.sessionId)
                // a snapshot from _releaseHoldAndFlush above has already cleared the
                // counter by the time this check runs, so we never take two in one tick
                if (this._eventsDroppedWhileIdle > 0 && bufferCanShip) {
                    this._tryTakeFullSnapshot()
                }
                this._scheduleJsonLdScan()
                this._scheduleFullSnapshot()
            }
        }
    }

    private _clearConditionalRecordingPersistence(): void {
        this._strategy?.clearConditionalRecordingPersistence()
    }

    get sdkDebugProperties(): Properties {
        return {
            // a recorder that another instance keeps from starting sends nothing, whatever its own sampling
            // says. Only the reported value changes: a stop that is still draining reads `status` to ship its tail.
            $recording_status: !this.isStarted && rrwebOwnedByOther(this) ? DISABLED : this.status,
            // "active" does not mean "uploading": a held epoch keeps its buffer until the user
            // interacts, and only this property tells a held session from a shipping one
            $sdk_debug_replay_flush_hold_reason: this._flushHoldReason,
            $sdk_debug_replay_internal_buffer_length: this._buffer.data.length,
            $sdk_debug_replay_internal_buffer_size: this._buffer.size,
            $sdk_debug_session_start: this._sessionStartTimestamp,
            $sdk_debug_replay_flushed_size: this._flushedSizeTracker?.currentTrackedSize(this.sessionId),
            $sdk_debug_replay_rrweb_error: this._rrwebError,
            [SDK_DEBUG_REPLAY_RRWEB_ATTACHED]: this._rrwebAttached,
            [SDK_DEBUG_REPLAY_RRWEB_START_ATTEMPTED]: this._rrwebStartAttempted,
            ...(this._rrwebMethodFailures > 0
                ? {
                      $sdk_debug_replay_rrweb_method_failures: this._rrwebMethodFailures,
                      $sdk_debug_replay_rrweb_last_method_error: this._lastRrwebMethodError,
                      $sdk_debug_replay_rrweb_recording_at_failure: this._rrwebRecordingAtLastFailure,
                      $sdk_debug_replay_rrweb_live_recorders: this._rrwebLiveRecorders,
                  }
                : {}),
            ...(this._rrwebRestarts > 0 ? { $sdk_debug_replay_rrweb_restarts: this._rrwebRestarts } : {}),
            // replay is on but another instance on the page records it
            ...(rrwebOwnedByOther(this) ? { $sdk_debug_replay_rrweb_owned_by_other_instance: true } : {}),
        }
    }

    /**
     * whether rrweb is observing the page, not merely constructed. rrweb returns its
     * stop handler synchronously even when it defers init() to a document event, so a
     * recorder that never observed anything would otherwise report itself as attached.
     */
    private get _rrwebAttached(): boolean {
        if (!this._stopRrweb) {
            return false
        }
        // recorder bundles older than isRecording can only report construction
        return getRRWebRecord()?.isRecording?.() ?? true
    }

    private _startRecorder() {
        if (this._stopRrweb) {
            return
        }
        if (this._rrwebStartInProgress) {
            // a restart from inside record()'s first emits; a second record() here would orphan one recorder
            this._rrwebStartInProgress.startRequested = this._rrwebStartInProgress.stopRequested
            return
        }
        this._rrwebStartAttempted = true

        // rrweb config info: https://github.com/rrweb-io/rrweb/blob/7d5d0033258d6c29599fb08412202d9a2c7b9413/src/record/index.ts#L28
        const sessionRecordingOptions: recordOptions = {
            // a limited set of the rrweb config options that we expose to our users.
            // see https://github.com/rrweb-io/rrweb/blob/master/guide.md
            blockClass: 'ph-no-capture',
            blockSelector: undefined,
            ignoreClass: 'ph-ignore-input',
            maskTextClass: 'ph-mask',
            maskTextSelector: undefined,
            maskTextFn: undefined,
            maskAllInputs: true,
            maskInputOptions: { password: true },
            maskInputFn: undefined,
            selectMaskingFn: undefined,
            maskAllElementAttributes: false,
            maskAttributeFn: undefined,
            slimDOMOptions: {},
            collectFonts: false,
            inlineStylesheet: true,
            // inlining every CSSRule of every sheet is the dominant cost of a full
            // snapshot on CSS-heavy pages, and it runs as one uninterruptible task.
            // We cap it here (rrweb itself stays unbounded) so the budget only turns
            // on when this config surface ships alongside the recorder; the overflow
            // is inlined across idle callbacks. The cap is in rules, not elapsed
            // time, so a single enormous sheet can't slip through, and ~10k rules
            // (a couple hundred ms in Chrome, well above Bootstrap's 2-3k) keeps it
            // inert for ordinary sites. Users can raise it, or set 0 to disable.
            inlineStylesheetBudgetRules: 10_000,
            recordCrossOriginIframes: false,
            sampling: undefined,
            attributeFilter: undefined,
        }

        // only allows user to set our allowlisted options
        const userSessionRecordingOptions = this._instance.config.session_recording
        for (const [key, value] of Object.entries(userSessionRecordingOptions || {})) {
            if (key in sessionRecordingOptions) {
                if (key === 'maskInputOptions') {
                    // ensure password config is set if not included
                    sessionRecordingOptions.maskInputOptions = { password: true, ...value }
                } else if (key === 'sampling') {
                    // only allow a narrow subset of rrweb's sampling options;
                    // canvas sampling is owned by the canvas recording config
                    const userSampling = (value ?? {}) as SessionRecordingSamplingConfig
                    const sampling: recordOptions['sampling'] = {}
                    if (!isUndefined(userSampling.mousemove)) {
                        sampling.mousemove = userSampling.mousemove
                    }
                    if (!isUndefined(userSampling.mouseInteraction)) {
                        sampling.mouseInteraction = userSampling.mouseInteraction
                    }
                    sessionRecordingOptions.sampling = sampling
                } else {
                    // oxlint-disable-next-line typescript/ban-ts-comment
                    // @ts-ignore
                    sessionRecordingOptions[key] = value
                }
            }
        }

        if (
            userSessionRecordingOptions?.captureJsonLd === true &&
            sessionRecordingOptions.slimDOMOptions !== true &&
            sessionRecordingOptions.slimDOMOptions !== 'all'
        ) {
            sessionRecordingOptions.slimDOMOptions = {
                ...sessionRecordingOptions.slimDOMOptions,
                script: true,
            }
        }

        if (this._instance.config.session_recording.compress_events ?? true) {
            sessionRecordingOptions.maxDepth = COMPRESSED_MAX_DEPTH
        }

        if (this._canvasRecording && this._canvasRecording.enabled) {
            sessionRecordingOptions.recordCanvas = true
            // canvas fps is owned by the canvas recording config; merge so that
            // user-provided sampling (e.g. mousemove) survives
            sessionRecordingOptions.sampling = {
                ...sessionRecordingOptions.sampling,
                canvas: this._canvasRecording.fps,
            }
            sessionRecordingOptions.dataURLOptions = { type: 'image/webp', quality: this._canvasRecording.quality }
            sessionRecordingOptions.canvasResolutionScale = this._canvasResolutionScale
            sessionRecordingOptions.canvasMasking = {
                // read live like regionsFn below: when true, rrweb skips canvas pixels
                // in DOM full snapshots, and it is re-evaluated at each snapshot so a
                // provider registered after recording started (via set_config) is
                // honored without a recorder restart
                configured: () => isFunction(this._instance.config.session_recording?.canvasCapture?.maskRegionsFn),
                // read live so a provider registered after recording started (e.g. by
                // a plugin that boots later than posthog-js) takes effect immediately.
                // undefined must stay distinct from null, or every canvas without a
                // provider would fail closed
                regionsFn: (canvas) => {
                    const fn = this._instance.config.session_recording?.canvasCapture?.maskRegionsFn
                    if (!isFunction(fn)) {
                        return undefined
                    }
                    try {
                        return fn(canvas) ?? null
                    } catch (e) {
                        if (!this._maskRegionsFnFailed) {
                            this._maskRegionsFnFailed = true
                            logger.warn('canvasCapture.maskRegionsFn threw, canvas frames will be skipped', e)
                        }
                        return null
                    }
                },
            }
        }

        if (this._masking) {
            sessionRecordingOptions.maskAllInputs = this._masking.maskAllInputs ?? true
            sessionRecordingOptions.maskTextSelector = this._masking.maskTextSelector ?? undefined
            sessionRecordingOptions.blockSelector = this._masking.blockSelector ?? undefined
            sessionRecordingOptions.maskAllElementAttributes = this._masking.maskAllElementAttributes ?? false
        }

        if (sessionRecordingOptions.maskAllElementAttributes && sessionRecordingOptions.maskAttributeFn) {
            // mutually exclusive, and the coarse option fails closed so a callback
            // cannot accidentally unmask what it hides
            sessionRecordingOptions.maskAttributeFn = undefined
            if (!this._hasWarnedExclusiveAttributeMasking) {
                this._hasWarnedExclusiveAttributeMasking = true
                logger.warn(
                    '`maskAllElementAttributes` and `maskAttributeFn` are mutually exclusive, and `maskAttributeFn` is being ignored. ' +
                        'Remove one of the two. Note that `maskAllElementAttributes` can also come from your project\'s "Privacy and masking" settings. ' +
                        'See https://posthog.com/docs/session-replay/privacy'
                )
            }
        }

        this._warnIfClientMaskingShadowsServer()

        const rrwebRecord = getRRWebRecord()
        if (!rrwebRecord) {
            logger.error(
                '_startRecorder was called but rrwebRecord is not available. This indicates something has gone wrong.'
            )
            return
        }

        if (sessionRecordingOptions.selectMaskingFn && rrwebRecord.supportsSelectMasking !== true) {
            logger.error('Session recording has not started: the recorder does not support selectMaskingFn.')
            return
        }

        // start() takes rrweb from another instance; the restart paths only run in the owner
        if (rrwebOwnedByOther(this)) {
            return
        }

        if (!this._checkOptOut() && this._optedOutWhileRecording) {
            // a new rrweb recorder takes its own full snapshot, so it is the resume. A timer or a
            // request of the stopped recorder, and the page's earlier performance entries, can still
            // reach this one
            this._optedOutWhileRecording = false
            this._resumedAfterOptOutAt = Date.now()
        }

        this._mutationThrottler =
            this._mutationThrottler ??
            new MutationThrottler(rrwebRecord, {
                refillRate: this._instance.config.session_recording.__mutationThrottlerRefillRate,
                bucketSize: this._instance.config.session_recording.__mutationThrottlerBucketSize,
                onBlockedNode: (id, node) => {
                    const message = `Too many mutations on node '${id}'. Rate limiting. This could be due to SVG animations or something similar`
                    logger.info(message, {
                        node: node,
                    })

                    this.log(LOGGER_PREFIX + ' ' + message, 'warn')
                },
                onDroppedAttributeMutations: (count) => (this._throttledMutationsDropped += count),
                bytesRefillRate: this._instance.config.session_recording.__mutationBytesRefillRate,
                bytesBucketSize: this._instance.config.session_recording.__mutationBytesBucketSize,
                resyncIntervalMs: this._fullSnapshotIntervalMillis,
                onDroppedOversizedMutation: (bytes) => {
                    if (this._oversizedMutationsDropped === 0) {
                        this.log(
                            LOGGER_PREFIX +
                                ' Dropped an oversized DOM mutation to keep the recording playable. The recording will resync with a full snapshot.',
                            'warn'
                        )
                    }
                    this._oversizedMutationsDropped += 1
                    this._oversizedMutationBytesDropped += bytes
                },
                requestFullSnapshot: () => this._tryTakeFullSnapshot(),
            })

        const selectMaskingFn = sessionRecordingOptions.selectMaskingFn
        this._selectMaskingFn = selectMaskingFn
        if (selectMaskingFn) {
            // rrweb masks the select when the policy throws; rethrow so that stays the case.
            sessionRecordingOptions.selectMaskingFn = (select) => {
                try {
                    return selectMaskingFn(select)
                } catch (error) {
                    if (!this._hasLoggedSelectMaskingError) {
                        this._hasLoggedSelectMaskingError = true
                        logger.warn('selectMaskingFn threw; affected selects are recorded as masked.', error)
                    }
                    throw error
                }
            }
        }
        const activePlugins = this._gatherRRWebPlugins()
        const sourceHandoff = this._styleRuleSourceHandoff
        const startAttempt = { stopRequested: false, startRequested: false }
        this._rrwebStartInProgress = startAttempt
        this._rrwebEmittedMeta = false
        let stopRrweb: listenerHandler | undefined
        // claimed before record() runs, because rrweb emits and accepts custom events before it returns
        const rrwebObject = getRRWeb()
        if (rrwebObject) {
            rrwebObject.recorderOwner = this
        }
        try {
            stopRrweb = rrwebRecord({
                emit: (event, _isCheckout, nonInteractive) => {
                    if (sourceHandoff?.cancelled || startAttempt.stopRequested) {
                        return
                    }
                    if (
                        sourceHandoff &&
                        this._styleRuleSourceHandoff === sourceHandoff &&
                        (this._instance.config.disable_session_recording || this._instance.has_opted_out_capturing())
                    ) {
                        sourceHandoff.cancel()
                        return
                    }
                    if (event.type === EventType.Meta) {
                        this._rrwebEmittedMeta = true
                    }
                    this.onRRwebEmit(event, nonInteractive)
                },
                plugins: activePlugins,
                errorHandler: (error, context) => {
                    // A host API patch shares its callback boundary with the native
                    // operation. Preserve the application's exception semantics when
                    // rrweb cannot reliably distinguish where that error originated.
                    if (context !== 'rrweb') {
                        return false
                    }
                    if (!this._hasLoggedRecorderCallbackError) {
                        this._hasLoggedRecorderCallbackError = true
                        logger.error('rrweb internal error - recording will continue but may be incomplete', error)
                    }
                    return true
                },
                ...sessionRecordingOptions,
                // rrweb defaults to the window load event, which waits for every image, font
                // and subframe, so a page whose load event is late or never fires records
                // nothing. A full snapshot only needs the DOM to exist, not every resource
                // loaded. A stylesheet still pending 5s after the snapshot keeps only its href,
                // so replay refetches it. Set after the spread so it is not a user option.
                recordAfter: 'DOMContentLoaded',
            })
        } finally {
            this._rrwebStartInProgress = undefined
            if (!stopRrweb) {
                this._releaseRrweb()
            }
        }
        if (stopRrweb) {
            this._rrwebLiveRecorders += 1
        }
        if (startAttempt.stopRequested) {
            // a stop or restart ran inside record()'s first emits, so apply it now that the handle exists
            if (stopRrweb) {
                this._stopRrwebRecorder(stopRrweb)
            }
            if (startAttempt.startRequested) {
                // the stop cancelled the handoff this start was bound to, and the new recorder must not inherit it
                const handoff = this._styleRuleSourceHandoff
                if (handoff?.cancelled) {
                    this._styleRuleSourceHandoff = undefined
                }
                this._startRecorder()
                this._styleRuleSourceHandoff = handoff
            }
            return
        }
        this._stopRrweb = stopRrweb

        if (!this._stopRrweb) {
            this._rrwebError = true
            logger.error(
                'rrweb failed to start - Loss of recording data is possible. Check the browser console for rrweb errors.'
            )
            return
        }

        this._rrwebError = false

        if (
            userSessionRecordingOptions?.captureJsonLd === true &&
            document &&
            window?.MutationObserver &&
            !this._jsonLdCapture
        ) {
            this._jsonLdCapture = startJsonLdCapture(document, window.MutationObserver, {
                maskUrl: (url) => this._maskReplayUrl(url),
                attributeFilter: sessionRecordingOptions.attributeFilter,
                blockClass: sessionRecordingOptions.blockClass,
                blockSelector: sessionRecordingOptions.blockSelector,
                isRecordedElement: (element) => rrwebRecord.mirror.getId(element) > 0,
                maskAllElementAttributes: sessionRecordingOptions.maskAllElementAttributes,
                maskAttributeFn: sessionRecordingOptions.maskAttributeFn,
                maskTextClass: sessionRecordingOptions.maskTextClass,
                maskTextSelector: sessionRecordingOptions.maskTextSelector,
                getCaptureState: () =>
                    this._instance.config.session_recording?.captureJsonLd !== true ||
                    this._urlTriggerMatching.urlBlocked ||
                    this._urlTriggerMatching.isCurrentUrlBlocked()
                        ? null
                        : this._canCaptureJsonLd(),
                emit: (jsonLd) => this._tryAddJsonLdEvent(jsonLd),
            })
            if (this._urlTriggerMatching.isCurrentUrlBlocked()) {
                this._jsonLdCapture.scan()
            }
        }

        // We reset the last activity timestamp, resetting the idle timer
        this._lastActivityTimestamp = Date.now()
        // stay unknown if we're not sure if we're idle or not
        this._isIdle = isBoolean(this._isIdle) ? this._isIdle : 'unknown'

        this.tryAddCustomEvent('$remote_config_received', this._remoteConfig)
        this._tryAddCustomEvent('$session_options', {
            sessionRecordingOptions,
            activePlugins: activePlugins.map((p) => p?.name),
        })

        // The signed identity and its claims authorize Conversations requests, so they stay out of the recording.
        const config: Partial<PostHogConfig> = { ...this._instance.config }
        delete config.identity_distinct_id
        delete config.identity_hash
        delete config.identity_claims
        this._tryAddCustomEvent('$posthog_config', { config })
    }

    tryAddCustomEvent(tag: string, payload: any): boolean {
        if (tag === USER_ACTIVITY_EVENT_TAG && isObject(payload)) {
            this._activityMarkPayloads.add(payload)
        }
        return this._tryAddCustomEvent(tag, payload)
    }
}
