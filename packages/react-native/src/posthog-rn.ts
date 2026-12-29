import { AppState, type AppStateStatus, Dimensions, Linking, Platform } from 'react-native'

import {
  CaptureLogOptions,
  CaptureLogger,
  JsonType,
  PostHogCoreBase,
  PostHogCoreOptions,
  PostHogEventProperties,
  PostHogFetchOptions,
  PostHogFetchResponse,
  PostHogLogs,
  PostHogLogsConfig,
  PostHogPersistedProperty,
  PostHogRemoteConfig,
  Survey,
  SurveyResponse,
  allSettled,
  logFlushError,
  maybeAdd,
  patchFetchForTracingHeaders,
  raceWithTimeout,
  safeSetTimeout,
  FeatureFlagResult,
  FeatureFlagValue,
  ErrorTracking as CoreErrorTracking,
  isEnabledFlagValue,
  isObject,
  PostHogFeatureFlagDetails,
  type PostHogFetchBodyBytes,
  type SendBatchOutcome,
  withoutNullMembers,
} from '@posthog/core'
import {
  AI_CAPTURE_ENDPOINT,
  ANALYTICS_CAPTURE_ENDPOINT,
  AiEventCap,
  CaptureError,
  type CaptureDroppedEvent,
  V1CaptureSender,
  canonicalizeUuid,
  eventUuidv7,
  resolveAiMaxEventBytes,
  serializeV1Event,
  wireProblem,
  type SerializedV1Event,
  type V1RequestIdentity,
  type V1SendDeferral,
} from '@posthog/core/capture-v1'
import { Properties } from '@posthog/types'
import {
  PostHogRNStorage,
  createEventsStorage,
  createLogsStorage,
  createEventsMemoryStorage,
  createLogsMemoryStorage,
  AI_EVENT_FILE_SUFFIX,
} from './storage'
import {
  CaptureAiLane,
  type CaptureAiEventFiles,
  CAPTURE_AI_DEFAULT_MAX_QUEUE_SIZE,
  CAPTURE_AI_DEFAULT_TIMEOUT_MS,
} from './capture-ai-lane'
import { getOtherProjectSurveyProgress } from './surveys/survey-progress'
import { resolveLogsConfig } from './logs-defaults'
import { version } from './version'
import { buildAiEventStorage, buildOptimisticAsyncStorage, getAppProperties } from './native-deps'
import {
  PostHogAutocaptureOptions,
  PostHogCaptureOptions,
  PostHogCustomAppProperties,
  PostHogCustomStorage,
  PostHogFeatureFlagOptions,
  PostHogFeatureFlagsLoaded,
  PostHogIsFeatureEnabledOptions,
  PostHogPushIdentityProvider,
  PostHogRageClickConfig,
  PostHogSessionReplayConfig,
} from './types'
import {
  getPlatformOS,
  getReactNativeVersion,
  getRemoteConfigBool,
  getRemoteConfigNumber,
  isHermes,
  isMacOS,
  isValidSampleRate,
  isWeb,
  NATIVE_CALL_TIMEOUT_MS,
} from './utils'
import { withReactNativeNavigation } from './frameworks/wix-navigation'
import {
  OptionalReactNativePlugin,
  OptionalReactNativePluginRejected,
  OptionalReactNativePluginVersion,
} from './optional/OptionalPlugin'
import { compressCaptureBody, isCaptureGzipAvailable } from './compression'
import { ErrorTracking, ErrorTrackingOptions } from './error-tracking'
import { getExceptionContext } from './error-tracking/exception-context'
import {
  SessionReplayTriggerGroupsEvaluator,
  parseSessionRecordingTriggerGroups,
  type SessionReplayTriggerGroup,
  type SessionReplayTriggerGroupsActivation,
  type SessionReplayTriggerGroupsDecision,
} from './session-replay/triggerGroups'
import { type PostHogReplayNetworkCapture, runWithoutNetworkCapture } from './session-replay/network-capture'
import {
  type ReplayNetworkClient,
  addTracingHeaders,
  applyLoadedRemoteConfig,
  applyRecordingSwitch,
  endStopHold,
  getReplayNetworkCapture,
  hasJsNetworkCaptureOptions,
  hasNetworkCaptureBridge,
  joinReplayNetworkCapture,
  leaveReplayNetworkCapture,
  nextRemoteConfigRequest,
  nextReplayStart,
  onAppStart,
  onAppStop,
  onNativeSession,
  onNativeSetup,
  onNativeStartRecording,
  onStopFailed,
  syncReplayNetworkState,
} from './session-replay/shared-network-capture'

export { PostHogPersistedProperty }

// The native SDK is process-wide and keeps only the first setup(), so one client owns its
// session and the other clients in the process leave it alone. A new client for the same
// project takes over, since it replaces a client the app no longer uses (e.g. a remounted
// PostHogProvider).
let nativeSessionOwner: PostHog | undefined

/** How many clients of each project token in this JS runtime haven't shut down, as posthog-ios and posthog-android track. */
const liveProjectTokens = new Map<string, number>()

// Once per process: the plugin-less replay warning prints without debug, so every client repeating it is noise.
let replayPluginMissingWarned = false

/**
 * Collapses RN's broader AppState status set into the OTLP `app.state`
 * enum (foreground|background). 'inactive' (iOS transition) and 'extension'
 * are treated as foreground — the app is still running JS, just not the
 * primary scene. 'unknown' returns undefined so the attribute is omitted
 * rather than guessed.
 */
function mapAppStateForLogs(state: AppStateStatus | undefined): 'foreground' | 'background' | undefined {
  if (state === 'background') {
    return 'background'
  }
  if (!state || state === 'unknown') {
    return undefined
  }
  return 'foreground'
}

// Native config readiness has no bridge notification, so manual starts need bounded timer
// retries as well as flags-driven retries. JS flags can finish loading before native config.
const MANUAL_RECORDING_START_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000]

// Native clears a replay hold and drains its replay queue on its own clock, so a `buffering`
// or `active` map is re-read from the capture path at most this often.
const NATIVE_REPLAY_STATUS_REFRESH_INTERVAL_MS = 5_000

const REPLAY_DEBUG_PROPERTIES_INTERVAL_MS = 30_000
// Registered for the session while v2 trigger groups are in effect.
const TRIGGER_GROUPS_DEBUG_PROPERTIES = [
  '$sdk_debug_replay_remote_trigger_matching_config',
  '$sdk_debug_replay_trigger_groups_count',
  '$sdk_debug_replay_matched_recording_trigger_groups',
]
const OPTIONAL_REPLAY_DEBUG_PROPERTIES = new Set([
  '$sdk_debug_session_start',
  '$sdk_debug_replay_capture_mode',
  '$sdk_debug_replay_flush_hold_reason',
  '$sdk_debug_replay_pending_trigger_conditions',
  ...TRIGGER_GROUPS_DEBUG_PROPERTIES,
])
const EVENTS_WITHOUT_REPLAY_DEBUG_PROPERTIES = ['$feature_flag_called', '$snapshot']
const UUIDV7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// The start time of the session an event's own `$session_id` names, while the SDK reports one: the SDK session's
// start, or for a registered or caller session id, the time its UUIDv7 embeds, or `undefined` when it is not a UUIDv7.
const sessionStartOf = (
  eventSessionId: JsonType | undefined,
  sdkSessionId: unknown,
  sdkSessionStart: JsonType | undefined
): JsonType | undefined => {
  if (sdkSessionStart === undefined || typeof eventSessionId !== 'string' || eventSessionId === sdkSessionId) {
    return sdkSessionStart
  }
  return UUIDV7_PATTERN.test(eventSessionId) ? parseInt(eventSessionId.replace(/-/g, '').slice(0, 12), 16) : undefined
}

// A null person or group property clears it, so these keep their nulls, as in posthog-ios 4.0.
const NULL_PRESERVING_PROPERTY_KEYS = ['$set', '$set_once', '$group_set']

// Null and undefined property members are left off the wire and the persisted queue, as native 4.0 does. This runs
// after `before_send`, so members a hook sets to null are removed too.
const withoutNullProperties = (message: PostHogEventProperties | null): PostHogEventProperties | null => {
  if (!message || !isObject(message.properties)) {
    return message
  }
  const properties = message.properties as PostHogEventProperties
  // A property whose getter throws must not fail the capture, so such an event is sent unchanged.
  try {
    let changed = false
    const kept: PostHogEventProperties = {}
    for (const [key, value] of Object.entries(properties)) {
      let next = value
      if (!NULL_PRESERVING_PROPERTY_KEYS.includes(key)) {
        if (value === null || value === undefined) {
          changed = true
          continue
        }
        next = withoutNullMembers(value)
        changed = changed || next !== value
      }
      // defineProperty, not assignment, so an own `__proto__` member is copied instead of setting the prototype.
      Object.defineProperty(kept, key, { value: next, enumerable: true, writable: true, configurable: true })
    }
    return changed ? { ...message, properties: kept } : message
  } catch {
    return message
  }
}

const isReplayDebugEvent = (eventName: unknown): boolean =>
  typeof eventName === 'string' &&
  eventName.startsWith('$') &&
  !EVENTS_WITHOUT_REPLAY_DEBUG_PROPERTIES.includes(eventName)

const isDebugPropertyKey = (key: string): boolean => key === '$recording_status' || key.startsWith('$sdk_debug_')

const omitProperties = (properties: JsonType, shouldOmit: (key: string) => boolean): JsonType => {
  if (!isObject(properties)) {
    return properties
  }
  const kept: PostHogEventProperties = {}
  for (const [key, value] of Object.entries(properties)) {
    if (!shouldOmit(key)) {
      // defineProperty, not assignment, so an own `__proto__` member is copied instead of setting the prototype.
      Object.defineProperty(kept, key, { value, enumerable: true, writable: true, configurable: true })
    }
  }
  return kept
}

const withoutDebugProperties = (properties: JsonType): JsonType => omitProperties(properties, isDebugPropertyKey)

type SessionReplayTriggerStatus = 'trigger_disabled' | 'trigger_pending' | 'trigger_activated'

// Every key the JS debug block owns; a build failure resets all of them alongside the error key.
const EMPTY_SESSION_REPLAY_DEBUG_PROPERTIES: { [key: string]: JsonType | undefined } = {
  $recording_status: undefined,
  $sdk_debug_session_start: undefined,
  $sdk_debug_pending_queue_size: undefined,
  $sdk_debug_replay_capture_mode: undefined,
  $sdk_debug_replay_event_trigger_status: undefined,
  $sdk_debug_replay_linked_flag_trigger_status: undefined,
  $sdk_debug_replay_pending_trigger_conditions: undefined,
  $sdk_debug_replay_flush_hold_reason: undefined,
  $sdk_debug_replay_internal_buffer_length: undefined,
  $sdk_debug_error_capturing_properties: undefined,
}

type ManualRecordingStartRequest = {
  // From nextReplayStart(), of the app's start that the request is for. Retries keep it.
  startOrder: number
  pending: boolean
  retryCount: number
  // False until the request has moved into the new session it asked for.
  resumeCurrent: boolean
  timer?: ReturnType<typeof setTimeout>
  // Set for the opt-in restore: holds the start until an event trigger fires in the current session.
  awaitEventTrigger?: boolean
  // Set while no replay config has loaded yet; the load that brings it retries the start.
  awaitReplayConfig?: boolean
  // Set while the trigger groups hold the start (pending or sampled out): only a newly activated
  // group can change that, so a repeat matching event must not re-evaluate it.
  heldByGroups?: boolean
  // Set when the groups hold a recording the app had started, which reset() keeps like a running one.
  appRecording?: boolean
}

// The batching defaults of posthog-ios and posthog-android.
const DEFAULT_FLUSH_INTERVAL_MS = 30000
const DEFAULT_MAX_BATCH_SIZE = 50

export interface PostHogOptions extends Omit<
  PostHogCoreOptions,
  'evaluationEnvironments' | 'disableRemoteConfig' | 'disable_capture_url_hashes'
> {
  /**
   * The interval in milliseconds between periodic flushes
   *
   * @default 30000
   */
  flushInterval?: number
  /**
   * The maximum number of queued messages to be flushed as part of a single batch (must be higher than `flushAt`)
   *
   * @default 50
   */
  maxBatchSize?: number
  /**
   * Allows you to provide the storage type.
   * 'file' will try to load the best available storage, the provided 'customStorage', 'customAsyncStorage' or in-memory storage.
   *
   * Events captured offline stay in the queue. A flush that fails with a network error keeps them and retries later.
   * With 'file', the queue is stored on the device and survives an app restart.
   *
   * @default 'file'
   */
  persistence?: 'memory' | 'file'
  /** Allows you to provide your own implementation of the common information about your App or a function to modify the default App properties generated */
  customAppProperties?:
    | PostHogCustomAppProperties
    | ((properties: PostHogCustomAppProperties) => PostHogCustomAppProperties)
  /**
   * Allows you to provide a custom asynchronous storage such as async-storage, expo-file-system or a synchronous storage such as mmkv.
   * If not provided, PostHog will attempt to use the best available storage via optional peer dependencies (async-storage, expo-file-system).
   * If `persistence` is set to 'memory', this option will be ignored.
   */
  customStorage?: PostHogCustomStorage

  /**
   * Headers sent with requests to the PostHog API. On capture requests, headers the SDK sets
   * itself, such as `Authorization` and `User-Agent`, replace yours.
   */
  requestHeaders?: { [header_name: string]: string }

  /**
   * Captures app lifecycle events such as Application Installed, Application Updated, Application Opened and Application Backgrounded. Application Opened carries `from_background`: `false` at launch, `true` when the app returns from the background.
   * Application Installed and Application Updated events are not supported with persistence set to 'memory'.
   * On by default from 4.39.0.
   *
   * @default true
   */
  captureAppLifecycleEvents?: boolean

  /**
   * Enable Recording of Session Replays for Android and iOS
   * Requires Record user sessions to be enabled in the PostHog Project Settings
   *
   * This option is read once, at setup. To record only some sessions, either gate recording
   * from your project settings (sampling, a linked flag, or event triggers), or leave this
   * option off and drive the recorder from your app with `startSessionRecording()` and
   * `stopSessionRecording()`.
   *
   * @default false
   */
  enableSessionReplay?: boolean

  /**
   * Configuration for Session Replay
   */
  sessionReplayConfig?: PostHogSessionReplayConfig

  /**
   * If enabled, the session id ($session_id) will be persisted across app restarts.
   * This is an option for back compatibility, so your current data isn't skewed with the new version of the SDK.
   * If this is false, the session id will be always reset on app restart.
   *
   * @default false
   */
  enablePersistSessionIdAcrossRestart?: boolean

  /**
   * Error Tracking Configuration
   */
  errorTracking?: ErrorTrackingOptions

  /**
   * Configure rage click (rage tap) detection on iOS.
   *
   * The native iOS SDK fires a `$rageclick` event when a user taps the same
   * area repeatedly in quick succession. The default thresholds (3 taps,
   * 30 points, 1 second) were tuned for web and frequently produce false
   * positives on mobile. Raise the thresholds or set `enabled: false` to
   * suppress them.
   *
   * Android is unaffected — posthog-android does not have native rage click
   * detection.
   *
   * Requires `@posthog/react-native-plugin`.
   */
  rageClickConfig?: PostHogRageClickConfig

  /**
   * Automatically include common device and app properties in feature flag evaluation.
   *
   * When enabled, the following properties are sent with every /flags request:
   * - $app_version: App version
   * - $app_build: App build number
   * - $app_namespace: App bundle identifier / namespace
   * - $os_name: Operating system name
   * - $os_version: Operating system version
   * - $device_type: Device type (Mobile, Desktop)
   * - $lib: Name of the SDK library
   * - $lib_version: Version of the SDK library
   *
   * This ensures feature flags that rely on these properties work correctly
   * without waiting for server-side processing of identify() calls.
   *
   * @default true
   */
  setDefaultPersonProperties?: boolean

  /**
   * Logs feature configuration. Enables structured log capture via
   * `posthog.captureLog(...)` or `posthog.logger.info(...)`. Records ship to
   * PostHog's logs product (`/i/v1/logs`) in OTLP format, batched on a timer,
   * AppState change, buffer fill, or manual `flushLogs()`.
   *
   * Capture is **unconditional** — calling the API ships records as long as
   * the SDK is initialized and the user hasn't opted out. The only blockers
   * are `optedOut`, missing/empty `body`, and missing API key.
   *
   * All fields below are optional; per-SDK defaults apply (mobile defaults
   * are tuned for cellular bandwidth and battery, ~50 logs/sec ceiling).
   *
   * @example Minimal — just service tagging, defaults for everything else
   * ```ts
   * new PostHog(key, {
   *   logs: { serviceName: 'my-app', environment: 'production' }
   * })
   * ```
   *
   * @example Tune for higher-volume logging
   * ```ts
   * new PostHog(key, {
   *   logs: {
   *     serviceName: 'my-app',
   *     rateCap: { maxLogs: 5000, windowMs: 60000 },
   *     maxBufferSize: 500,
   *     beforeSend: (r) => r.body.includes('secret') ? null : r,
   *   }
   * })
   * ```
   */
  logs?: PostHogLogsConfig

  /**
   * How {@link PostHog.captureAi} request bodies are compressed, separately from
   * `disableCompression`. On iOS and Android, `'gzip'` needs `@posthog/react-native-plugin` 3.0 or newer,
   * which gzips natively; without it, bodies are sent uncompressed.
   *
   * @default 'gzip'
   */
  captureAiCompression?: 'gzip' | 'none'

  /**
   * Maximum number of {@link PostHog.captureAi} events kept in their queue before the oldest are
   * dropped. AI events can be megabytes, so this is lower than `maxQueueSize`. The queue also keeps
   * at most 50 MiB of AI events, whatever this is set to. A value of `0` or less uses the default.
   *
   * With the default storage on iOS and Android, unsent AI events are stored as files in the app's
   * cache directory, which isn't backed up, so they are sent on the next launch if the app is killed.
   * The OS may clear that directory when the device is low on space. With `persistence: 'memory'`,
   * `customStorage`, or where Expo's file system isn't available, unsent AI events are kept only in
   * memory.
   *
   * @default 100
   */
  captureAiMaxQueueSize?: number

  /**
   * Timeout, in milliseconds, of a {@link PostHog.captureAi} request. AI requests can carry several
   * MB, so this is longer than `requestTimeout`. A value of `0` or less uses the default. After a
   * request times out, its events are sent again in batches half the size.
   *
   * @default 60000
   */
  captureAiRequestTimeoutMs?: number

  /**
   * The largest {@link PostHog.captureAi} event to send whole, in bytes of its serialized `properties`, as PostHog
   * measures it. A larger event is sent without `$ai_input`, `$ai_output`, `$ai_output_choices`, `$ai_input_state`,
   * `$ai_output_state` and `$ai_tools`, with `$ai_content_removal_reason: 'event_too_large'` and
   * `$ai_event_bytes_before_removal` set, so its model, token and cost data still arrive. The SDK drops an event still
   * over the limit, or with none of those properties, and `captureAi()` returns `undefined`. PostHog tells the SDK your
   * project's cap, which the SDK keeps across launches, and the SDK uses the lower of the two. A value above 48000000
   * uses 48000000, and a value below 1 uses the default.
   *
   * @default your project's cap, 12000000 until PostHog names it
   */
  captureAiMaxEventBytes?: number

  /**
   * Overrides the language used when rendering translated survey copy.
   * When unset, the SDK falls back to the persisted person property `language`
   * and then the device locale.
   */
  overrideDisplayLanguage?: string | null

  /**
   * Whether to automatically register this device's push token so PostHog
   * Workflows can target it. Requires `@posthog/react-native-plugin`.
   *
   * Your app still owns permission — PostHog only observes the token the OS hands
   * back, and never sees later refreshes. Forward those to
   * {@link PostHog.registerPushNotificationToken} yourself.
   *
   * Not supported on web or macOS.
   *
   * @default true
   */
  capturePushNotificationSubscriptions?: boolean

  /**
   * Whether to automatically capture `$push_notification_opened` on a notification
   * tap. Requires `@posthog/react-native-plugin`.
   *
   * Fires for pushes from any provider, not just PostHog's — but title and body are
   * attached only for PostHog's own, so third-party notification text never reaches
   * analytics. On Android, taps that launch the app and taps while it's running are both
   * captured; call {@link PostHog.capturePushNotificationOpened} for the taps it misses.
   *
   * The native SDK builds and sends this event, so JS `before_send` never sees it.
   *
   * On iOS a tap can reach the app before your JS runs, so the SDK installs a hook at launch to
   * catch a tap that cold-launches the app. Two switches gate automatic capture there, and
   * `false` on either one means the SDK sends no `$push_notification_opened` of its own (an
   * explicit {@link PostHog.capturePushNotificationOpened} call still captures):
   *
   * - This option set to `false` turns capture off when `setup()` runs and releases the launch
   *   hook, dropping the tap it was holding. The hook is still installed for the window between
   *   launch and `setup()`.
   * - `com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_OPENED` set to `false` in `Info.plist`
   *   (Expo: `ios.infoPlist`) skips the launch hook entirely, so nothing is installed before your
   *   JS runs, and forces capture off at `setup()` even when this option is `true`. It is the
   *   same key posthog-flutter reads.
   *
   * Not supported on web.
   *
   * @default true
   */
  capturePushNotificationOpened?: boolean

  /**
   * Mints a signed identity-verification token for push subscription requests.
   * Only needed when your PostHog project requires identity verification for push.
   * Requires `@posthog/react-native-plugin`.
   *
   * Called with the current `distinctId` and `appId`. Mint on your backend (HS256,
   * `sub` = distinctId, an `app_id` claim, `aud` = `posthog:push_identity`), never
   * in the app. Return `null` to send the request unauthenticated; a slow or
   * throwing implementation does the same after 10 seconds.
   */
  pushIdentityProvider?: PostHogPushIdentityProvider
}

/**
 * Marks a `captureAi()` event so `enqueue()` routes it to the AI lane. `_admission` gets the uuid of
 * the event the lane queued, per call, so a nested `captureAi()` can't overwrite it.
 */
type CaptureAiOptions = PostHogCaptureOptions & { _captureAi?: true; _admission?: { uuid?: string } }

// sdk-specs event-batcher: capture v1 requests carry at most 5 MiB of event bytes.
const CAPTURE_V1_BATCH_BYTE_TARGET = 5 * 1024 * 1024

// Outside PostHogPersistedProperty, so reset() keeps it and it never becomes an event property. The events storage
// it lives in is the project token's own, so a client of another token never reads it.
const AI_MAX_EVENT_BYTES_KEY = 'capture_ai_max_event_bytes'

/** Printed whatever `debug` is. */
const warnInConsole = (message: string): void => {
  try {
    console.warn(`[PostHog] ${message}`)
  } catch {
    // A throwing console must not break the caller, such as a send that got a response.
  }
}

export class PostHog extends PostHogCoreBase {
  private _persistence: PostHogOptions['persistence']
  private _defaultOptIn: boolean
  private _nativeSetUpBeforeJs = false
  // Settles once JS knows whether native was set up before it, and has adopted it if so.
  private _earlyNativeDetect: Promise<void> = Promise.resolve()
  private _eventsStorage: PostHogRNStorage
  private _logsStorage: PostHogRNStorage
  private _aiEventFiles?: CaptureAiEventFiles
  private _aiLane: CaptureAiLane
  private _aiEventCap: AiEventCap
  // Set once storage has loaded, so a learned cap can be written to it.
  private _aiEventCapStorable = false
  // Set while `_shutdown` runs: core's drain loop calls `flush()`, and the AI lane drains on its own there.
  private _shuttingDown = false
  private _captureAiSender?: V1CaptureSender
  private _captureAiCompression: 'gzip' | 'none' = 'gzip'
  private _analyticsCompression: 'gzip' | 'none' = 'gzip'
  private _loggedNoGzip = false
  // Set when another client in this JS runtime had this client's project token when it was created.
  private _sharesProjectToken = false
  private _tracksProjectToken = false
  private _captureAiTimeoutMs = CAPTURE_AI_DEFAULT_TIMEOUT_MS
  private _appProperties: PostHogCustomAppProperties = {}
  private _appLanguage: string | undefined
  private _malformedFlagPayloads = new Set<string>()
  private _currentSessionId?: string | undefined
  // The session the JS replay evaluation last decided for. Tracked apart from _currentSessionId, which is
  // only set once native initializes: a session that samples out never initializes native, and the next
  // session must still be re-evaluated on rotation.
  private _replayEvaluatedSessionId?: string | undefined
  private _enableSessionReplay?: boolean
  private _sessionReplayNativeInitialized: boolean = false
  private _nativeErrorTrackingInitialized: boolean = false
  // Initialized: setup() ran carrying push config, so a live native instance exists.
  // Unsupported: no native plugin is installed, so push can never start — latched so the
  // enable check stops recomputing, without claiming an instance that isn't there.
  private _pushNativeInitialized: boolean = false
  private _earlyNativeAdoptedInitialized: boolean = false
  private _fatalJsCaptureNativeInitialized: boolean = false
  private _pushNativeUnsupported: boolean = false
  private _sessionReplayMacOSWarned: boolean = false
  // Last applied recording state; the native bridge is only crossed on a change.
  private _sessionReplayRecordingActive?: boolean
  private readonly _replayNetworkClient: ReplayNetworkClient = {
    project: `${this.projectToken}\0${this.host}`,
    host: this.host,
    getReplayConfig: () => this._sessionReplayOptions?.sessionReplayConfig,
    wantsReplay: () => (this._isEnableSessionReplay() && this._sessionReplayWanted) || this._sessionReplayStartedByApp,
    isOptedOut: () => this.optedOut,
    getSnapshotEndpoint: () => this._getSessionReplaySnapshotEndpoint(),
    getPersistedSessionId: () => this.getPersistedProperty<string>(PostHogPersistedProperty.SessionId),
    getCachedRemoteConfig: () => this.getPersistedProperty(PostHogPersistedProperty.RemoteConfig),
    logWarning: (message) => this._logger.warn(message),
  }
  // Every object that was in the RemoteConfig cache. Core resolves a failed load with one of them, and a
  // successful one with an object that it never caches.
  private _cachedRemoteConfigs = new WeakSet<object>()
  // The number of the /config request in flight. Core gives every call made meanwhile the response of that request.
  private _remoteConfigRequest?: number
  private _replayNetworkBridgeUnsupportedWarned = false
  private _replayNetworkNotAppliedWarned = false
  // Settles after the evaluation that follows the last opt-in. Unset while none is on its way to native.
  private _replayOptIn?: Promise<void>
  // True when the last evaluation wanted to record but the native start failed, so the next
  // matching trigger-group event retries it.
  private _sessionReplayStartFailed = false
  // Whether the app wants replay on: enableSessionReplay at setup, then the last
  // startSessionRecording()/stopSessionRecording() made with consent. Opt-in restarts replay only
  // when it is set; internal stops (linked flag, sampling) leave it alone.
  private _sessionReplayWanted: boolean = false
  // The nextReplayStart() number of that startSessionRecording(). A recording that is paused and resumed keeps it, so
  // it does not lift a stop that another client made after it.
  private _appReplayStartOrder: number = 0
  // Set once native confirms a manual start made with consent, cleared by stopSessionRecording() and
  // optOut(), so the opt-in evaluation leaves a recording the app started alone.
  private _sessionReplayStartedByApp: boolean = false
  private _manualRecordingStartRequest?: ManualRecordingStartRequest
  // Timer retries of an automatic start native refused, bounded like manual-start retries.
  private _automaticStartRetry?: { attempts: number; timer?: ReturnType<typeof setTimeout> }
  private _replayConfigLoadRetry?: { attempts: number; timer?: ReturnType<typeof setTimeout> }
  // Set by _shutdown() and terminal: an evaluation after it must not set native up, start it or arm a retry.
  private _isShutDown = false
  // Serializes re-arm evaluations so concurrent flags reloads don't interleave.
  private _sessionReplayEvalChain: Promise<void> = Promise.resolve()
  // Serializes every JS->native command (identity, consent, push) so they reach native in
  // call order. See _enqueueNative.
  private _nativeChain: Promise<void> = Promise.resolve()
  private _sessionReplayOptions?: PostHogOptions
  // Native's own replay debug map, refreshed fire-and-forget on lifecycle/state-change events.
  // `undefined` until the first refresh lands; JS-derived values stand until then.
  private _nativeSessionReplayDebugProperties?: { [key: string]: JsonType }
  private _nativeSessionReplayDebugRefreshQueued = false
  private _nativeSessionReplayDebugRefreshedAt = 0
  // Bumped on invalidation so a refresh already in flight cannot write a pre-invalidation map.
  private _nativeSessionReplayDebugGeneration = 0
  // Wall-clock time the last event carrying the optional debug bundle was accepted; the next
  // bundle is allowed once REPLAY_DEBUG_PROPERTIES_INTERVAL_MS has passed since.
  private _replayDebugBundleAcceptedAt?: number
  private _replayDebugBundleClaimed = false
  // Event names that gate session replay (remote `sessionRecording.eventTriggers`). Cached in
  // memory so the capture hot path never reads storage. Empty when replay is off or unconfigured.
  private _sessionReplayEventTriggers: string[] = []
  // Non-null while v2 is in effect; this JS layer owns the event and screen legs.
  private _sessionReplayTriggerGroups: SessionReplayTriggerGroup[] | null = null
  private _triggerGroupsScreenCheckedConfig: unknown
  private _triggerGroupsEvaluator = new SessionReplayTriggerGroupsEvaluator()
  // The session the trigger group debug keys were registered for; undefined while unregistered.
  private _triggerGroupsDebugSessionId?: string
  // Minimum duration native holds a recording for: the lowest among activated groups (0 when none
  // sets one) under v2, null to leave native on the project's flat minimum.
  private _nativeMinimumDurationMs: number | null = null
  // undefined until sent to the current native instance.
  private _lastSentMinimumDurationMs: number | null | undefined
  private _minimumDurationUnsupportedWarned = false
  private _eventsStoragePreloadSucceeded = true
  private _fatalCaptureObservation?: {
    eventUuid: string
    prepareNativeCapture: (queued: PostHogEventProperties) => (() => Promise<void>) | undefined
    queued: boolean
    nativeCapture?: () => Promise<void>
  }
  private _disableSurveys: boolean
  private _errorTracking: ErrorTracking
  private _logs: PostHogLogs
  // Resolved logs config — kept around so lifecycle handlers (AppState
  // background, _shutdown) can read the configured flush-time budgets without
  // reaching back into the user's options object.
  private _resolvedLogsConfig: ReturnType<typeof resolveLogsConfig>
  // Cached, foreground/background view of the app's lifecycle. Read on the
  // log-capture hot path (per record) so we tag every log with whether it
  // happened in foreground or background. Updated by the AppState listener
  // and seeded from `AppState.currentState` at construction.
  private _currentAppState?: 'foreground' | 'background'
  // Whether the app has been active since this instance was created, so a launch that started in the
  // foreground and backgrounded during async startup still captures its launch Application Opened.
  private _hasBeenActive: boolean
  private _surveysReadyPromise: Promise<void> | null = null
  private _surveysReady: boolean = false
  private _setDefaultPersonProperties: boolean
  private _overrideDisplayLanguage: string | null
  private _featureFlagsLoaded = false
  private _requestHeaders: { [header_name: string]: string } = {}
  private _captureV1Sender?: V1CaptureSender
  // Resends of events capture asked to send again: how many waits in a row, and when the next may start.
  private _captureResendCount = 0
  private _captureResendAt = 0
  private _captureResendTimer?: ReturnType<typeof setTimeout>
  private _queuedBytesCheckTimer?: ReturnType<typeof setTimeout>
  // Only the size is kept, so a queued event never holds a second, serialized copy.
  private _queuedEventSizes = new WeakMap<PostHogEventProperties, number>()
  // The events capture left to send again, by queued uuid in queue order, and the request they came from.
  private _captureResend?: { uuids: string[]; request: V1RequestIdentity }
  // Set once shutdown() returns, so a capture response that lands later schedules no resend.
  private _captureShutDown = false
  // Aborted once shutdown ends, so an analytics send still compressing or in flight then never reaches the network.
  private readonly _captureSendAbort = new AbortController()
  // While shutdown drains, its own hold waits out resends; a background timer would send outside that drain.
  private _captureShuttingDown = false

  /**
   * The project token the client was created with.
   *
   * @deprecated Use `projectToken` instead.
   */
  get apiKey(): string {
    return this.projectToken
  }

  /**
   * Creates a new PostHog instance for React Native. See [`PostHogOptions`](#posthogoptions) for all configuration options.
   *
   * If you prefer not to use the PostHogProvider, you can initialize PostHog in its own file and import the instance from there.
   *
   * {@label Initialization}
   *
   * @example
   * ```ts
   * // posthog.ts
   * import PostHog from 'posthog-react-native'
   *
   * export const posthog = new PostHog('<ph_project_token>', {
   *   host: '<ph_client_api_host>'
   * })
   *
   * // Then you can access PostHog by importing your instance
   * // Another file:
   * import { posthog } from './posthog'
   *
   * export function MyApp1() {
   *     useEffect(async () => {
   *         posthog.capture('event_name')
   *     }, [posthog])
   *
   *     return <View>Your app code</View>
   * }
   * ```
   *
   * @public
   *
   * @param projectToken - Your PostHog project token, which starts with `phc_`. Find it in your project
   *   settings: https://us.posthog.com/settings/project-details#variables
   * @param options - PostHog configuration options
   */
  constructor(projectToken: string, options?: PostHogOptions) {
    const normalizedProjectToken = typeof projectToken === 'string' ? projectToken.trim() : ''
    if (!normalizedProjectToken) {
      console.error('You must pass your PostHog project token. The client will be disabled.')
    }
    // Capture rejects personal API keys, so a secret key never reaches the wire.
    const personalApiKey = normalizedProjectToken.startsWith('phx_')
    if (personalApiKey) {
      console.error(
        'A personal API key ("phx_...") was passed where the project token ("phc_...") belongs. The client will be disabled.'
      )
    }

    const batchingOptions: PostHogOptions = {
      ...options,
      flushInterval: options?.flushInterval ?? DEFAULT_FLUSH_INTERVAL_MS,
      maxBatchSize: options?.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE,
    }
    super(normalizedProjectToken, personalApiKey ? { ...batchingOptions, disabled: true } : batchingOptions)
    // A personal API key disables the client and is a secret, so it's neither tracked nor logged.
    if (normalizedProjectToken && !personalApiKey) {
      const live = liveProjectTokens.get(normalizedProjectToken) ?? 0
      this._sharesProjectToken = live > 0
      liveProjectTokens.set(normalizedProjectToken, live + 1)
      this._tracksProjectToken = true
    }
    this.on('featureflags', () => {
      this._featureFlagsLoaded = true
    })
    this._isInitialized = false
    // Replay has no macOS backend, so opt-in has nothing to restart there.
    this._sessionReplayWanted = options?.enableSessionReplay === true && !isMacOS()
    this._persistence = options?.persistence ?? 'file'
    this._defaultOptIn = options?.defaultOptIn ?? true
    this._disableSurveys = options?.disableSurveys ?? false
    this._errorTracking = new ErrorTracking(this, options?.errorTracking, this._logger, {
      captureFatalException: (error, hint, eventUuid, timestamp, prepareNativeCapture) =>
        this._captureFatalAndChooseOwner(eventUuid, prepareNativeCapture, () =>
          this.captureExceptionInternal(error, { $exception_level: 'fatal' as CoreErrorTracking.SeverityLevel }, hint, {
            uuid: eventUuid,
            timestamp,
          })
        ),
      // Other events may still be queued behind the exception, so the fatal path waits for
      // the JS store to land even when native owns the exception itself.
      waitForJSPersist: async () => {
        await this._initPromise
        return this._eventsStorage.waitForPersistSuccess()
      },
      // Memory-mode apps don't have AsyncStorage, and the native SDK's queue is disk-backed:
      // handing it the exception would land data the rest of the SDK promises never to touch
      // disk. Keep the event in the JS queue there instead.
      getPersistenceMode: () => this._persistence || 'file',
      waitForStorageReady: async () => {
        await this._initPromise
        return this._eventsStoragePreloadSucceeded
      },
      isNativeCaptureReady: () => this._isNativePluginInitialized(),
    })
    this._setDefaultPersonProperties = options?.setDefaultPersonProperties ?? true
    this._overrideDisplayLanguage = options?.overrideDisplayLanguage?.trim() || null
    this._requestHeaders = options?.requestHeaders ?? {}

    // Either build the app properties from the existing ones
    this._appProperties =
      typeof options?.customAppProperties === 'function'
        ? options.customAppProperties(getAppProperties())
        : options?.customAppProperties || getAppProperties()

    // Resolve storage and construct the logs module BEFORE registering the
    // AppState listener — the listener body references `this._logs` and
    // `this._eventsStorage`, and while AppState.addEventListener('change')
    // only fires on changes (not at registration), the dependency direction
    // should be explicit: dependencies first, callbacks that use them second.
    let storagePromise: Promise<void> | undefined

    let theStorage: PostHogCustomStorage | undefined
    // A personal API key is a secret, and storage names hold the token, so its disabled client keeps state in memory.
    if (this._persistence === 'file' && !personalApiKey) {
      theStorage = options?.customStorage ?? buildOptimisticAsyncStorage()
    }

    if (theStorage) {
      // A missing token is no project's token, so it leaves the 4.x state for a project's client.
      const takeOverLegacy = normalizedProjectToken !== ''
      this._eventsStorage = createEventsStorage(theStorage, this.projectToken, takeOverLegacy)
      this._logsStorage = createLogsStorage(theStorage, this.projectToken, takeOverLegacy)
      // AI events can be megabytes, so they are stored only in Expo's cache directory, outside the
      // app's backups. Custom storage and AsyncStorage (whose Android rows and database are
      // size-limited) keep them in memory. A disabled client leaves stored AI events for a later enabled launch.
      const aiEventStorage =
        this.isDisabled || options?.customStorage ? undefined : buildAiEventStorage(this.projectToken)
      if (aiEventStorage) {
        this._aiEventFiles = {
          storage: aiEventStorage,
          suffix: AI_EVENT_FILE_SUFFIX,
          projectToken: this.projectToken,
        }
      }
      // `allSettled` so one pipeline's preload failure doesn't block the other. The failing
      // cache starts empty; future writes still target its configured storage backend.
      const preloads: Array<['events' | 'logs', Promise<void>]> = []
      if (this._eventsStorage.preloadPromise) {
        void this._eventsStorage.preloadPromise.catch(() => {
          this._eventsStoragePreloadSucceeded = false
        })
        preloads.push(['events', this._eventsStorage.preloadPromise])
      }
      if (this._logsStorage.preloadPromise) {
        preloads.push(['logs', this._logsStorage.preloadPromise])
      }
      if (preloads.length > 0) {
        storagePromise = allSettled(preloads.map(([, p]) => p)).then((results) => {
          results.forEach((r, i) => {
            if (r.status === 'rejected') {
              this._logger.error(`PostHog ${preloads[i][0]} storage preload failed:`, r.reason)
            }
          })
        })
      }
    } else {
      this._eventsStorage = createEventsMemoryStorage()
      this._logsStorage = createLogsMemoryStorage()
    }
    this._analyticsCompression = options?.disableCompression ? 'none' : 'gzip'
    this._aiEventCap = new AiEventCap(
      resolveAiMaxEventBytes(options?.captureAiMaxEventBytes, warnInConsole),
      warnInConsole
    )
    this._aiLane = this._createCaptureAiLane(options)
    if (this.isDisabled) {
      this._aiLane.stop()
    }

    // Seed from sync `AppState.currentState` so the very first capture (which
    // can happen before any 'change' event fires) is already tagged. Maps
    // RN's broader status set into the OTLP `app.state` enum's
    // foreground/background dichotomy.
    this._currentAppState = mapAppStateForLogs(AppState.currentState)
    this._hasBeenActive = AppState.currentState === 'active'

    this._resolvedLogsConfig = resolveLogsConfig(options?.logs)
    this._logs = new PostHogLogs(
      this,
      this._resolvedLogsConfig,
      this._logger,
      () => {
        // Pulled at capture time so each tag reflects state at the moment
        // the log was fired, not at flush.
        const flags = this.getFeatureFlagValues()
        const flagKeys = flags ? Object.keys(flags) : undefined
        return {
          distinctId: this.getDistinctId() || undefined,
          sessionId: this.getSessionId() || undefined,
          screenName: (this.sessionProps?.$screen_name as string | undefined) || undefined,
          appState: this._currentAppState,
          activeFeatureFlags: flagKeys && flagKeys.length > 0 ? flagKeys : undefined,
        }
      },
      (fn) => this.wrap(fn),
      // Block between batches on the logs-storage disk write so a crash can't
      // replay an already-sent batch. Events do the equivalent via
      // `flushStorage()` (events-storage side). Mirror per-pipeline so one
      // pipeline's slow disk doesn't stall the other.
      () => this._logsStorage.waitForPersist()
    )

    // NOTE: this listener is registered for the lifetime of the PostHog
    // instance and is never explicitly removed. RN apps typically construct
    // a single long-lived PostHog and keep it until process exit, so a leak
    // doesn't matter in practice; just be aware that constructing many
    // instances (e.g. in tests without an explicit teardown) would
    // accumulate listeners.
    AppState.addEventListener('change', (state) => {
      // ignore unknown state (usually initial state, the app might not be ready yet)
      if (state === 'unknown') {
        return
      }
      if (state === 'active') {
        this._hasBeenActive = true
      }

      // Update before kicking off the flush — captures that race the flush
      // (e.g. fired in a `componentWillUnmount` triggered by backgrounding)
      // should already see the new state.
      const mapped = mapAppStateForLogs(state)
      if (mapped) {
        this._currentAppState = mapped
      }

      // Flush on every transition, including foreground→active. Foreground
      // flush is technically redundant (the timer would catch up shortly),
      // but it's cheap and keeps the lifecycle handler symmetric — no
      // special-casing of which transitions should drain.
      void this.flush().catch(async (err) => {
        await logFlushError(err)
      })
      // Flush buffered logs alongside events — OS may suspend or terminate the
      // process next, and anything left in the queue won't get a second chance
      // until the app is next foregrounded. On background, race the flush
      // against `backgroundFlushBudgetMs` so a slow network can't run past
      // the OS-imposed background window (~30s on iOS). Foreground/active
      // transitions don't need a budget — the app is staying alive.
      const isBackgrounding = mapped === 'background'
      const logsFlushPromise = isBackgrounding
        ? this._logs.flushWithTimeout(this._resolvedLogsConfig.backgroundFlushBudgetMs)
        : this._logs.flush()
      void logsFlushPromise.catch(async (err) => {
        await logFlushError(err)
      })
      // Persist pending writes before the OS may suspend the process.
      void this._eventsStorage.waitForPersist()
      void this._logsStorage.waitForPersist()
      void this._aiLane.waitForPersist()

      if (state === 'active') {
        this.getSessionId()
        this._refreshNativeSessionReplayDebugProperties()
      }
    })

    const initAfterStorage = (): void => {
      // A cap capture named while storage loaded is newer than the stored one, which the load put back.
      this._aiEventCapStorable = true
      const learnedWhileLoading = this._aiEventCap.learned
      if (learnedWhileLoading === undefined) {
        this._aiEventCap.observe(this._eventsStorage.getItem(AI_MAX_EVENT_BYTES_KEY))
      } else {
        this._eventsStorage.setItem(AI_MAX_EVENT_BYTES_KEY, learnedWhileLoading)
      }
      // Clear flag overrides persisted by 4.x's overrideFeatureFlag().
      this.setPersistedProperty(PostHogPersistedProperty.OverrideFeatureFlags, null)
      // reset session id on app restart
      const enablePersistSessionIdAcrossRestart = options?.enablePersistSessionIdAcrossRestart
      if (!enablePersistSessionIdAcrossRestart) {
        this.setPersistedProperty(PostHogPersistedProperty.SessionId, null)
        this.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, null)
        this.setPersistedProperty(PostHogPersistedProperty.SessionStartTimestamp, null)
      }

      this.setupBootstrap(options)

      // Seed device_id from the anonymous id at init time so existing installs
      // get a stable device-level identifier; once set, it survives identify()
      // and reset() independently of anonymous_id.
      if (!this.getPersistedProperty(PostHogPersistedProperty.DeviceId)) {
        const anonId = this.getAnonymousId()
        if (anonId) {
          this.setPersistedProperty(PostHogPersistedProperty.DeviceId, anonId)
        }
      }

      // Set default person properties for flags if enabled
      if (this._setDefaultPersonProperties) {
        this._setDefaultPersonPropertiesForFlags(false)
      }

      this._isInitialized = true

      if (this.isDisabled) {
        // Native set up early from Info.plist or AndroidManifest keys runs whatever JS decides.
        this._earlyNativeDetect = this._detectEarlyNativeSetup()
        return
      }

      // Preload error tracking state from cached remote config.
      // This gates error tracking autocapture before the fresh remote config is fetched.
      const cachedRemoteConfig = this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(
        PostHogPersistedProperty.RemoteConfig
      )
      if (cachedRemoteConfig) {
        this._cachedRemoteConfigs.add(cachedRemoteConfig)
        this._errorTracking.onRemoteConfig(cachedRemoteConfig.errorTracking)
      }

      this._loadRemoteConfig().finally(() => {
        this._notifySurveysReady()
      })

      // captureAppLifecycleEvents defaults to true; only skip if explicitly set to false
      if (options?.captureAppLifecycleEvents !== false) {
        void this.captureAppLifecycleEvents()
      }

      void this.persistAppVersion()

      void this.startSessionReplay(options, cachedRemoteConfig ?? undefined)

      this._earlyNativeDetect = this._detectEarlyNativeSetup()

      // Re-evaluate session replay on every flags load/reload so the linked flag
      // gates recording without an app restart. A pending manual start can also retry here,
      // even when replay was disabled at setup.
      this.on('featureflags', () => {
        if (this._shouldEvaluateSessionReplay()) {
          void this._evaluateAndStartSessionReplay()
        }
        this._refreshNativeSessionReplayDebugProperties()
        void this._syncNativeReplayNetworkState()
      })

      this._joinReplayNetworkCapture()

      const tracingHostnames = options?.addTracingHeaders
      if (!this._isShutDown && tracingHostnames && tracingHostnames.length > 0) {
        addTracingHeaders(this._replayNetworkClient, () => patchFetchForTracingHeaders(this, tracingHostnames))
      }
    }

    // For async storage, we wait for the storage to be ready before we start the SDK
    // For sync storage we can start the SDK immediately
    if (storagePromise) {
      this._initPromise = storagePromise.then(initAfterStorage)
    } else {
      this._initPromise = Promise.resolve()
      initAfterStorage()
    }
  }

  // Native set up early, from Info.plist or AndroidManifest keys, runs whether or not a JS feature
  // needs it. Set it up from JS too, so it follows JS identity, consent and session. Early setup
  // waits for JS to run once, so this also sets native up when the keys are there but it hasn't.
  private async _detectEarlyNativeSetup(): Promise<void> {
    const plugin = OptionalReactNativePlugin
    if (isWeb() || !plugin || typeof plugin.isNativeSetUp !== 'function') {
      return
    }
    // A client disabled for a missing or personal key says nothing about the native project.
    if (this.isDisabled && (!this.projectToken || this.projectToken.startsWith('phx_'))) {
      return
    }
    try {
      if ((await plugin.isNativeSetUp(this.projectToken, this.host)) !== true) {
        return
      }
    } catch (e) {
      this._logger.warn(`Failed to check whether native PostHog is set up: ${e}.`)
      return
    }
    this._nativeSetUpBeforeJs = true
    if (this.isDisabled) {
      // A disabled duplicate of the client that owns native mustn't opt that client out.
      if (nativeSessionOwner && nativeSessionOwner !== this && this._isSameProjectAs(nativeSessionOwner)) {
        return
      }
      // A disabled client tracks nothing, so native captures nothing either, on later launches too.
      try {
        await plugin.setOptOut(true)
      } catch (e) {
        this._logger.warn(`Failed to opt native PostHog out: ${e}.`)
      }
      return
    }
    await this._evaluateAndStartSessionReplay()
  }

  // Another project's client leaves native set up before JS alone.
  private _adoptsEarlyNative(): boolean {
    return this._nativeSetUpBeforeJs && (!nativeSessionOwner || this._isSameProjectAs(nativeSessionOwner))
  }

  /**
   *
   * @internal
   *
   */
  public async ready(): Promise<void> {
    await this._initPromise
  }

  async reloadRemoteConfigAsync(): Promise<PostHogRemoteConfig | undefined> {
    const request = (this._remoteConfigRequest ??= nextRemoteConfigRequest())
    let response: PostHogRemoteConfig | undefined
    try {
      response = await super.reloadRemoteConfigAsync()
    } finally {
      if (this._remoteConfigRequest === request) {
        this._remoteConfigRequest = undefined
      }
    }
    if (response) {
      // A failed load resolves with a cached config, which may be older than what native reported since.
      if (!this._cachedRemoteConfigs.has(response)) {
        applyLoadedRemoteConfig(this._replayNetworkClient, response, request)
      }
      void this._syncNativeReplayNetworkState()
    }
    return response
  }

  private async _loadRemoteConfig(): Promise<void> {
    try {
      const response = await this.reloadRemoteConfigAsync()
      if (response) {
        // Applies the remote autocapture kill-switch at the earliest authoritative
        // point; the flags response may apply it again later.
        this._errorTracking.onRemoteConfig(response.errorTracking)
        this._handleSurveysFromRemoteConfig(response)
      }
    } catch (error) {
      this._logger.error('Error loading remote config:', error)
    }
    this._scheduleReplayConfigLoadRetry()
  }

  // Replay waits for the config on a first launch, and core never retries /config, so without
  // this a failed first load would keep replay off until the app restarts.
  // A manual start that begins waiting on the config gets a fresh budget, as its own retries do.
  private _scheduleReplayConfigLoadRetry(freshBudget = false): void {
    if (this._isShutDown || !this._isReplayConfigUnknown() || !this._shouldEvaluateSessionReplay()) {
      return
    }
    const retry = (this._replayConfigLoadRetry ??= { attempts: 0 })
    if (freshBudget && retry.timer === undefined) {
      retry.attempts = 0
    }
    const delay = MANUAL_RECORDING_START_RETRY_DELAYS_MS[retry.attempts]
    if (retry.timer !== undefined || delay === undefined) {
      return
    }
    retry.timer = safeSetTimeout(() => {
      retry.timer = undefined
      if (this._isShutDown || !this._isReplayConfigUnknown()) {
        return
      }
      retry.attempts++
      void this._loadRemoteConfig()
    }, delay)
  }

  /**
   * Called when remote config has been loaded (from either the remote config endpoint or the flags endpoint).
   * Gates error tracking autocapture based on the remote config response.
   *
   * Session replay config (consoleLogRecordingEnabled, sampleRate, capturePerformance.network_timing) is already
   * cached via PostHogPersistedProperty.RemoteConfig and applied at startup in startSessionReplay().
   *
   * @internal
   */
  protected onRemoteConfig(response: PostHogRemoteConfig): void {
    this._errorTracking.onRemoteConfig(response.errorTracking)
    // Core notifies here only when no flags load follows (or after that load, which re-evaluates on its
    // own), so apply the freshly cached replay config now: without preloadFeatureFlags, or with remote
    // flags disabled, nothing else would evaluate it. The evaluation is serialized and deduplicated.
    // A project disable (`sessionRecording: false`) disarms the triggers and groups, then evaluates: the
    // evaluation reads the disable from the cached /config and stops a recorder JS started.
    if (response.sessionRecording === false) {
      this._sessionReplayEventTriggers = []
      this._sessionReplayTriggerGroups = null
      this._unregisterTriggerGroupsDebugProperties()
      if (this._shouldEvaluateSessionReplay()) {
        void this._evaluateAndStartSessionReplay()
      }
      return
    }
    const freshReplayConfig = typeof response.sessionRecording === 'object' && response.sessionRecording !== null
    if (freshReplayConfig && this._shouldEvaluateSessionReplay()) {
      void this._evaluateAndStartSessionReplay()
    }
  }

  /**
   * Resolves the storage instance for a given persisted-property key.
   * `LogsQueue` routes to `_logsStorage` (the token's dedicated logs file);
   * every other key routes to `_eventsStorage`. Single source of
   * truth for routing — extending to new logs-scoped keys is a one-line
   * edit here.
   */
  private _storageForKey(key: PostHogPersistedProperty): PostHogRNStorage {
    return key === PostHogPersistedProperty.LogsQueue ? this._logsStorage : this._eventsStorage
  }

  getPersistedProperty<T>(key: PostHogPersistedProperty): T | undefined {
    return this._storageForKey(key).getItem(key) as T | undefined
  }

  setPersistedProperty<T>(key: PostHogPersistedProperty, value: T | null): void {
    const storage = this._storageForKey(key)
    if (key === PostHogPersistedProperty.RemoteConfig && typeof value === 'object' && value !== null) {
      this._cachedRemoteConfigs.add(value)
    }
    if (key === PostHogPersistedProperty.SurveysInProgress && value === null) {
      const otherProjects = getOtherProjectSurveyProgress(this)
      otherProjects.length ? storage.setItem(key, otherProjects) : storage.removeItem(key)
      this._events.emit('surveysReset', undefined)
    } else {
      value !== null ? storage.setItem(key, value) : storage.removeItem(key)
    }
    if (key === PostHogPersistedProperty.RemoteConfig || key === PostHogPersistedProperty.SessionReplay) {
      // Core stores these only from a response, and before it emits the flags that start the evaluation.
      applyRecordingSwitch(
        this._replayNetworkClient,
        this._isReplayDisabledForProject(
          this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig)
        )
      )
    }
    if (key === PostHogPersistedProperty.PersonProperties) {
      // Notify surveys after the in-memory write, including unsets and resets,
      // without waiting for a feature flag reload.
      this._events.emit('personProperties', value)
    }
  }

  /**
   * Waits for any pending storage operations to complete.
   * This ensures data has been safely written to async storage before
   * considering events as sent, preventing duplicate events on app crash/restart.
   */
  protected async flushStorage(): Promise<void> {
    await this._eventsStorage.waitForPersist()
  }

  /**
   * Drain both pipelines on shutdown. Run in parallel so the logs final
   * flush + timer teardown doesn't serialize behind events (and vice-versa).
   * `_logs.shutdown()` swallows its own errors — a transient logs failure
   * must not break events shutdown.
   *
   * Logs use the smaller of `terminationFlushBudgetMs` and the caller's
   * `shutdownTimeoutMs` so a final flush can never run past the caller's
   * shutdown SLA, while still respecting the configured logs-specific
   * termination budget when it's tighter.
   *
   * After the flushes, drain any debounced storage writes that weren't already
   * persisted via the queue-advance path — `setPersistedProperty` calls for
   * distinctId, sessionId, deviceId, feature flag overrides, etc. only arm a
   * debounced write. The drain runs in `finally` so a timed-out flush still
   * persists them, and its await is bounded by the time left in the shutdown
   * SLA so a hung storage backend can't run past it.
   */
  async _shutdown(shutdownTimeoutMs: number = 30000): Promise<void> {
    this._isShutDown = true
    leaveReplayNetworkCapture(this._replayNetworkClient, nativeSessionOwner?._replayNetworkClient)
    if (this._tracksProjectToken) {
      this._tracksProjectToken = false
      const live = (liveProjectTokens.get(this.projectToken) ?? 1) - 1
      if (live > 0) {
        liveProjectTokens.set(this.projectToken, live)
      } else {
        liveProjectTokens.delete(this.projectToken)
      }
    }
    this._cancelManualRecordingStart()
    this._cancelAutomaticStartRetry()
    clearTimeout(this._replayConfigLoadRetry?.timer)
    this._captureShuttingDown = true
    if (this._captureResendTimer) {
      clearTimeout(this._captureResendTimer)
      this._captureResendTimer = undefined
    }
    clearTimeout(this._queuedBytesCheckTimer)
    this._queuedBytesCheckTimer = undefined
    if (nativeSessionOwner === this) {
      nativeSessionOwner = undefined
    }
    const start = Date.now()
    this._shuttingDown = true
    try {
      const remainingMs = Math.max(0, shutdownTimeoutMs - (Date.now() - start))
      const logsBudgetMs = Math.min(remainingMs, this._resolvedLogsConfig.terminationFlushBudgetMs)
      await Promise.all([
        this._logs.shutdown(logsBudgetMs),
        super._shutdown(remainingMs),
        this.isDisabled ? Promise.resolve() : this._shutdownAiLane(start, shutdownTimeoutMs),
      ])
    } finally {
      this._aiLane.stop()
      // The final flush can schedule another resend; nothing may send after shutdown.
      if (this._captureResendTimer) {
        clearTimeout(this._captureResendTimer)
        this._captureResendTimer = undefined
      }
      this._captureResendAt = 0
      this._captureShutDown = true
      this._captureSendAbort.abort()
      this._replayDebugBundleAcceptedAt = undefined
      this._replayDebugBundleClaimed = false
      this._errorTracking.shutdown()
      // Sync drain runs inside waitForPersist before the race below; the race
      // only bounds the await for in-flight async writes.
      const remainingMs = Math.max(0, shutdownTimeoutMs - (Date.now() - start))
      const drain = Promise.all([
        this._eventsStorage.waitForPersist(),
        this._logsStorage.waitForPersist(),
        this._aiLane.waitForPersist(),
      ])
      await raceWithTimeout(drain, remainingMs)
    }
  }

  // Like the analytics shutdown, the time limit starts once initialization completes, which hands the lane any
  // events captured before it.
  private async _shutdownAiLane(start: number, shutdownTimeoutMs: number): Promise<void> {
    await this._initPromise
    const remainingMs = Math.max(0, shutdownTimeoutMs - (Date.now() - start))
    await raceWithTimeout(this._aiLane.shutdown(remainingMs), remainingMs, () => {
      this._aiLane.stop()
      this._logger.critical(
        'PostHog AI events were still sending when shutdown timed out. Some may not have been sent.',
        { shutdownTimeoutMs }
      )
    })
  }

  fetch(url: string, options: PostHogFetchOptions): Promise<PostHogFetchResponse> {
    // Bypass capture even when this client does not own it: another client's replay must not record these requests.
    return runWithoutNetworkCapture(url, () => fetch(url, options))
  }

  getLibraryId(): string {
    return 'posthog-react-native'
  }

  getLibraryVersion(): string {
    return version
  }

  getCustomUserAgent(): string {
    if (Platform.OS === 'web') {
      return ''
    }
    return `${this.getLibraryId()}/${this.getLibraryVersion()}`
  }

  // crypto.getRandomValues when the runtime has it, e.g. with react-native-get-random-values; Math.random otherwise.
  protected generateEventUuid(): string {
    return eventUuidv7()
  }

  // Events carry user data, AI events also prompts and outputs, so debug mode logs only names, uuids and counts.
  protected describeDebugPayload(payload: any): any {
    if (Array.isArray(payload)) {
      return `${payload.length} item(s)`
    }
    if (payload instanceof Error) {
      return `${payload.name}: ${payload.message}`
    }
    if (typeof payload === 'string') {
      return payload
    }
    if (payload && typeof payload === 'object' && typeof payload.event === 'string') {
      return payload.uuid === undefined ? { event: payload.event } : { event: payload.event, uuid: payload.uuid }
    }
    return undefined
  }

  debug(enabled: boolean = true): void {
    super.debug(enabled)
    // Debug mode can only be turned on once the client exists, so this is logged then, like the native SDKs log it
    // at setup when debug is on. Once per client.
    if (enabled && this._sharesProjectToken) {
      this._sharesProjectToken = false
      this._logger.info(`Project token: ${this.projectToken} already has a PostHog instance.`)
    }
    // Once per client: requests going out uncompressed is otherwise invisible.
    if (
      enabled &&
      !this._loggedNoGzip &&
      this._analyticsCompression === 'gzip' &&
      Platform.OS !== 'web' &&
      // On Android this is a React Native limit, not a missing plugin, so the hint below doesn't apply.
      Platform.OS !== 'android' &&
      !isCaptureGzipAvailable()
    ) {
      this._loggedNoGzip = true
      this._logger.info(
        'Requests are sent uncompressed: gzip on iOS needs @posthog/react-native-plugin 3.0 or later. See https://posthog.com/docs/libraries/react-native'
      )
    }
  }

  protected getCustomHeaders(): { [key: string]: string } {
    return { ...super.getCustomHeaders(), ...this._requestHeaders }
  }

  // CompressionStream is missing on iOS and Android, where the plugin gzips natively instead.
  protected isCompressionAvailable(): boolean {
    return isCaptureGzipAvailable()
  }

  /** Gzips the requests core sends itself, such as OTLP logs, with the same compressor as capture v1. */
  protected async compressPayload(payload: string): Promise<PostHogFetchBodyBytes | null> {
    try {
      return (await compressCaptureBody(payload, 'gzip')) as PostHogFetchBodyBytes | null
    } catch {
      return null
    }
  }

  /**
   * Sends queued events to capture v1 (`/i/v1/analytics/events`), one attempt per flush. Events
   * capture asks to send again, or that got no response, stay queued and are resent after a wait of
   * 1 second doubling to 30 seconds, with jitter. The resend carries only those events, as the next
   * attempt of the same request.
   */
  protected async sendBatch(batchMessages: (PostHogEventProperties | undefined)[]): Promise<void | SendBatchOutcome> {
    const resend = this._captureResend
    this._captureResend = undefined
    const exactResend =
      resend && batchMessages.length === resend.uuids.length && this._leadsWithResend(batchMessages, resend.uuids)
    const retryOf = exactResend ? resend.request : undefined
    const batchIndices = new Map<SerializedV1Event, number>()
    const drops: CaptureDroppedEvent[] = []
    for (const [index, message] of batchMessages.entries()) {
      if (!message) {
        continue
      }
      const queuedUuid = typeof message.uuid === 'string' ? message.uuid : undefined
      const drop = (details: string, reason: string): void => {
        this._logger.warn(`Dropping event "${String(message.event)}": ${reason}.`)
        drops.push({ uuid: (queuedUuid && canonicalizeUuid(queuedUuid)) ?? String(queuedUuid), details })
      }
      const problem = wireProblem(message)
      if (problem) {
        drop('invalid event', problem)
        continue
      }
      let serialized: SerializedV1Event
      try {
        serialized = this._serializeForCapture(message)
      } catch (error) {
        // The error's message can carry event data, so only its type is logged.
        drop('unserializable event', `it can't be serialized (${error instanceof Error ? error.name : typeof error})`)
        continue
      }
      batchIndices.set(serialized, index)
    }
    if (drops.length > 0) {
      const error = new CaptureError({
        endpoint: ANALYTICS_CAPTURE_ENDPOINT,
        requestId: '',
        drops,
        retryExhausted: [],
      })
      error.message = `Dropped ${drops.length} event(s) for ${ANALYTICS_CAPTURE_ENDPOINT} before sending: ${[...new Set(drops.map((d) => d.details))].join(', ')}`
      this._emitCaptureError(error)
    }

    let deferral: V1SendDeferral | undefined
    const kept = await this._getCaptureV1Sender().send([...batchIndices.keys()], {
      signal: this._captureSendAbort.signal,
      keepUnsent: true,
      onDeferred: (reason) => {
        deferral = reason
      },
      retryOf,
    })
    if (!deferral) {
      this._captureResendCount = 0
      this._captureResendAt = 0
      if (this._captureResendTimer) {
        clearTimeout(this._captureResendTimer)
        this._captureResendTimer = undefined
      }
      return
    }
    if (!deferral.tooLarge) {
      this._scheduleCaptureResend(deferral.retryAfterMs)
    }
    this._logger.info(`Keeping ${kept.length} events to send again: ${deferral.reason}.`)
    const keepIndices = kept
      .map((event) => batchIndices.get(event))
      .filter((index): index is number => index !== undefined)
    // The whole request has one deadline, so a batch too big for the network to upload in time is resent in halves.
    const timedOut = deferral.timedOut === true && keepIndices.length > 1
    // A halved batch starts over as new requests.
    if (!deferral.tooLarge && !timedOut) {
      const uuids = keepIndices.map((index) => batchMessages[index]?.uuid)
      if (uuids.every((uuid): uuid is string => typeof uuid === 'string')) {
        this._captureResend = { uuids, request: deferral.request }
      }
    }
    return { keepIndices, tooLarge: deferral.tooLarge, timedOut }
  }

  protected resendBatchSize(messages: (PostHogEventProperties | undefined)[]): number | undefined {
    const resend = this._captureResend
    return resend && this._leadsWithResend(messages, resend.uuids) ? resend.uuids.length : undefined
  }

  // Whether `messages` starts with the events left to resend, in order. Eviction or a clear breaks the match.
  private _leadsWithResend(messages: (PostHogEventProperties | undefined)[], uuids: string[]): boolean {
    return messages.length >= uuids.length && uuids.every((uuid, index) => messages[index]?.uuid === uuid)
  }

  protected batchByteTarget(): number {
    return CAPTURE_V1_BATCH_BYTE_TARGET
  }

  protected batchEventBytes(message: PostHogEventProperties): number {
    if (wireProblem(message)) {
      return 0
    }
    try {
      return this._serializeForCapture(message).bytes
    } catch {
      return 0
    }
  }

  // batchEventBytes() and sendBatch() see the same message objects in one flush, so each is serialized once.
  private _serializedForCapture = new WeakMap<PostHogEventProperties, SerializedV1Event>()

  private _serializeForCapture(message: PostHogEventProperties): SerializedV1Event {
    let serialized = this._serializedForCapture.get(message)
    if (!serialized) {
      const queuedUuid = typeof message.uuid === 'string' ? message.uuid : undefined
      const uuid = (queuedUuid !== undefined ? canonicalizeUuid(queuedUuid) : undefined) ?? eventUuidv7()
      serialized = serializeV1Event({ ...message, uuid })
      this._serializedForCapture.set(message, serialized)
    }
    return serialized
  }

  // Holds every flush while capture waits; shutdown() waits it out when it fits in its timeout.
  protected flushHoldMs(): number {
    return Math.max(0, this._captureResendAt - Date.now())
  }

  private _scheduleCaptureResend(retryAfterMs: number | undefined): void {
    if (this._captureShutDown) {
      return
    }
    const maxWaitMs = 30_000
    const jitter = 0.75 + 0.5 * Math.random()
    // Cap before jitter so waits at the ceiling stay spread out.
    const baseMs = Math.min(1000 * 2 ** Math.min(this._captureResendCount, 5), maxWaitMs)
    const backoffMs = Math.min(baseMs * jitter, maxWaitMs)
    const waitMs = retryAfterMs === undefined ? backoffMs : Math.max(backoffMs, Math.min(retryAfterMs, maxWaitMs))
    this._captureResendCount++
    this._captureResendAt = Date.now() + waitMs
    if (this._captureResendTimer) {
      clearTimeout(this._captureResendTimer)
      this._captureResendTimer = undefined
    }
    if (this._captureShuttingDown) {
      return
    }
    this._captureResendTimer = safeSetTimeout(() => {
      this._captureResendTimer = undefined
      // Timers can fire a little early, which would otherwise leave the hold in place with nothing rescheduled.
      this._captureResendAt = 0
      void this.flushAutomatic().catch(logFlushError)
    }, waitMs)
  }

  // A throwing listener must not stop delivery or decide which events stay queued.
  private _emitCaptureError(error: CaptureError): void {
    try {
      this._events.emit('error', error)
    } catch (e) {
      this._logger.error('An error listener threw:', e)
    }
  }

  private _getCaptureV1Sender(): V1CaptureSender {
    this._captureV1Sender ??= this._newCaptureV1Sender(
      ANALYTICS_CAPTURE_ENDPOINT,
      this._analyticsCompression,
      this.requestTimeout
    )
    return this._captureV1Sender
  }

  private _getCaptureAiSender(): V1CaptureSender {
    this._captureAiSender ??= this._newCaptureV1Sender(
      AI_CAPTURE_ENDPOINT,
      this._captureAiCompression,
      this._captureAiTimeoutMs,
      (value) => this._learnAiEventCap(value)
    )
    return this._captureAiSender
  }

  /**
   * Takes a cap capture named for this project, and stores it for the next launch when it changes. Until storage has
   * loaded it stays in memory, as a write would persist the incomplete cache over the stored identity and events.
   */
  private _learnAiEventCap(value: unknown): void {
    const before = this._aiEventCap.learned
    this._aiEventCap.observe(value)
    const learned = this._aiEventCap.learned
    if (learned !== before && this._aiEventCapStorable) {
      this._eventsStorage.setItem(AI_MAX_EVENT_BYTES_KEY, learned)
    }
  }

  private _newCaptureV1Sender(
    path: typeof ANALYTICS_CAPTURE_ENDPOINT | typeof AI_CAPTURE_ENDPOINT,
    compression: 'gzip' | 'none',
    requestTimeoutMs: number,
    onMaxEventBytes?: (value: unknown) => void
  ): V1CaptureSender {
    // Printed whatever `debug` is, once per status: a 404 keeps every event queued and a 401 drops them. The
    // host is left out, so credentials in its userinfo, path or query never reach the console.
    const warnedStatuses = new Set<number>()
    const warnOnStatus = (status: number): void => {
      const warning =
        status === 404
          ? `${path} returned 404. Events stay queued and are retried. If you use a reverse proxy or self-host PostHog, make sure it serves ${path}.`
          : status === 401
            ? `${path} returned 401, events were dropped. If you use a reverse proxy, make sure it forwards the Authorization header.`
            : undefined
      if (warning === undefined || warnedStatuses.has(status)) {
        return
      }
      warnedStatuses.add(status)
      warnInConsole(warning)
    }
    return new V1CaptureSender(
      {
        host: this.host,
        path,
        projectToken: this.projectToken,
        libraryId: this.getLibraryId(),
        libraryVersion: this.getLibraryVersion(),
        userAgent: this.getCustomUserAgent() || undefined,
        extraHeaders: this.getCustomHeaders(),
        historicalMigration: this.historicalMigration,
        compression,
        requestTimeoutMs,
        // Resends wait between flushes instead, so a failure never holds a flush open.
        maxRetries: 0,
        isDebug: this.isDebug,
      },
      {
        // The platform follows redirects. On react-native-web, `redirect: 'manual'` would hide a 307/308
        // behind status 0 and the batch would be dropped.
        fetch: async (url, { redirect: _redirect, ...fetchOptions }) => {
          const response = await this.fetch(url, fetchOptions)
          warnOnStatus(response.status)
          return response
        },
        compress: compressCaptureBody,
        onError: (error, summary) => {
          this._logger.warn(summary)
          this._emitCaptureError(error)
        },
        onMaxEventBytes,
      }
    )
  }

  private _createCaptureAiLane(options?: PostHogOptions): CaptureAiLane {
    const positive = (value: number | undefined): number | undefined =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
    const compression = options?.captureAiCompression
    if (compression === 'gzip' || compression === 'none') {
      this._captureAiCompression = compression
    } else if (compression !== undefined) {
      this._logger.warn(`captureAiCompression "${String(compression)}" is not supported; using gzip.`)
    }
    this._captureAiTimeoutMs = positive(options?.captureAiRequestTimeoutMs) ?? CAPTURE_AI_DEFAULT_TIMEOUT_MS
    const maxQueueSize = Math.max(
      1,
      Math.floor(positive(options?.captureAiMaxQueueSize) ?? CAPTURE_AI_DEFAULT_MAX_QUEUE_SIZE)
    )
    return new CaptureAiLane(
      this._aiEventFiles,
      {
        // A queue smaller than flushAt would evict events before a count flush could send them.
        flushAt: Math.min(this.flushAt, maxQueueSize),
        maxBatchSize: Math.max(this.flushAt, options?.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE),
        flushIntervalMs: options?.flushInterval ?? DEFAULT_FLUSH_INTERVAL_MS,
        maxQueueSize,
        maxEventBytes: () => this._aiEventCap.limit(),
        // Read later, as the constructor assigns _initPromise after it creates the lane.
        limitLoaded: () => this._initPromise,
      },
      () => this._getCaptureAiSender(),
      this._logger,
      (drops) => {
        const error = new CaptureError({
          endpoint: AI_CAPTURE_ENDPOINT,
          requestId: '',
          drops,
          retryExhausted: [],
        })
        error.message = `Dropped ${drops.length} event(s) for ${AI_CAPTURE_ENDPOINT} before sending: ${[...new Set(drops.map((d) => d.details))].join(', ')}`
        this._emitCaptureError(error)
      }
    )
  }

  protected prepareMessage(message: any, options?: PostHogCaptureOptions): PostHogEventProperties {
    const prepared = super.prepareMessage(message, options)
    const eventOptions: unknown = options?.options
    if (eventOptions !== undefined) {
      // A copy, so a caller changing its object later doesn't change the queued event.
      prepared.options = isObject(eventOptions) ? { ...eventOptions } : (eventOptions as JsonType)
    }
    return prepared
  }

  protected enqueue(type: string, message: any, options?: PostHogCaptureOptions, explicitRoute?: string): void {
    if ((options as CaptureAiOptions | undefined)?._captureAi) {
      this._enqueueAi(type, message, options)
      return
    }
    super.enqueue(type, message, options, explicitRoute)
    this._scheduleQueuedBytesCheck()
  }

  // Flushes once 5 MiB of analytics events is queued, as flushAt does for a count. It runs after
  // capture() returns, so capture never serializes the event.
  private _scheduleQueuedBytesCheck(): void {
    if (this._queuedBytesCheckTimer || this._captureShuttingDown) {
      return
    }
    this._queuedBytesCheckTimer = safeSetTimeout(() => {
      this._queuedBytesCheckTimer = undefined
      if (this._captureShuttingDown) {
        return
      }
      const queue = this.getPersistedProperty<{ message?: PostHogEventProperties }[]>(PostHogPersistedProperty.Queue)
      if (!queue || queue.length >= this.flushAt) {
        return
      }
      let bytes = 0
      for (const item of queue) {
        const message = item?.message
        // A malformed stored entry counts as nothing here; the flush discards it.
        if (isObject(message)) {
          bytes += this._queuedEventBytes(message)
        }
        if (bytes >= CAPTURE_V1_BATCH_BYTE_TARGET) {
          void this.flushAutomatic().catch(logFlushError)
          return
        }
      }
    }, 0)
  }

  private _queuedEventBytes(message: PostHogEventProperties): number {
    let bytes = this._queuedEventSizes.get(message)
    if (bytes === undefined) {
      try {
        bytes = wireProblem(message) ? 0 : serializeV1Event(message).bytes
      } catch {
        bytes = 0
      }
      this._queuedEventSizes.set(message, bytes)
    }
    return bytes
  }

  private _enqueueAi(type: string, message: any, options?: PostHogCaptureOptions): void {
    this.wrap(() => {
      if (this.optedOut) {
        return
      }
      const processed = this.processBeforeEnqueue(this.prepareMessage(message, options), true)
      if (processed === null) {
        return
      }
      const normalized = this.normalizeMessage(processed)
      const queuedUuid = this._aiLane.enqueue(normalized)
      if (queuedUuid !== undefined) {
        normalized.uuid = queuedUuid
        const admission = (options as CaptureAiOptions | undefined)?._admission
        if (admission) {
          admission.uuid = queuedUuid
        }
        try {
          this._maybeActivateEventTrigger(normalized.event)
        } catch (e) {
          this._logger.error(`Session replay event trigger check failed: ${e}.`)
        }
        this._maybeActivateTriggerGroupsSafely(normalized.event, normalized.properties)
        this._events.emit(type, normalized)
      }
    })
  }

  getCommonEventProperties(): PostHogEventProperties {
    // On iOS, 'screen' is UIScreen.main, which ignores resizable windows and stays the outer display on
    // foldables. 'window' is the app's window. Android's 'window' can exclude system bars, so keep 'screen' there.
    const { width, height } = Dimensions.get(Platform.OS === 'ios' ? 'window' : 'screen')
    return {
      ...super.getCommonEventProperties(),
      ...this._appProperties,
      ...(this._appLanguage !== undefined && { $app_language: this._appLanguage }),
      $screen_height: height,
      $screen_width: width,
    }
  }

  // The event `$timezone` when the app properties have one, none when `customAppProperties` sets it to null or '',
  // else the JS runtime's. The default app properties have `$timezone` only when expo-localization or
  // react-native-localize provides it.
  protected getFlagsRequestTimezone(): string | undefined {
    if ('$timezone' in this._appProperties) {
      const timezone = this._appProperties.$timezone
      return typeof timezone === 'string' && timezone ? timezone : undefined
    }
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
    } catch {
      return undefined
    }
  }

  // The replay debug keys are stamped on every enqueue path, including autocapture, which skips
  // buildPayload. A registered or caller value of the same name wins, except for
  // `$sdk_debug_pending_queue_size`: the SDK's depth replaces it, and a healthy queue leaves it off. The optional bundle goes only on an event that claimed it. `$snapshot` and a
  // minimal $feature_flag_called envelope get none.
  private _stampReplayDebugProperties(message: PostHogEventProperties, includeOptionalBundle: boolean): void {
    const properties = (message.properties ?? {}) as { [key: string]: JsonType | undefined }
    // The trigger group keys are registered for the session, so they ride only the event that
    // carries the optional bundle. Core stamps session properties before it rotates the session,
    // and the new session's groups are only registered once its evaluation runs.
    if (
      this._triggerGroupsDebugSessionId !== undefined &&
      (!includeOptionalBundle || properties.$session_id !== this._triggerGroupsDebugSessionId)
    ) {
      for (const key of TRIGGER_GROUPS_DEBUG_PROPERTIES) {
        delete properties[key]
      }
    }
    if (
      message.event === '$snapshot' ||
      (message.event === '$feature_flag_called' &&
        properties.$feature_flag_has_experiment === false &&
        this.isMinimalFlagCalledEventsEnabled())
    ) {
      return
    }
    const stamped = { ...properties }
    const debugProperties = this._sessionReplayDebugProperties()
    debugProperties.$sdk_debug_session_start = sessionStartOf(
      stamped.$session_id,
      this.getPersistedProperty(PostHogPersistedProperty.SessionId),
      debugProperties.$sdk_debug_session_start
    )
    for (const [key, value] of Object.entries(debugProperties)) {
      if (key === '$sdk_debug_pending_queue_size') {
        stamped[key] = value
      } else if ((includeOptionalBundle || !OPTIONAL_REPLAY_DEBUG_PROPERTIES.has(key)) && stamped[key] == null) {
        stamped[key] = value
      }
    }
    message.properties = stamped as { [key: string]: JsonType }
  }

  // Runs once per enqueued event on the hot path, so it only reads state: no getSessionId()
  // (rotates the session) and no bridge calls. Every owned key is written on each call,
  // `undefined` when absent.
  private _sessionReplayDebugProperties(): { [key: string]: JsonType | undefined } {
    try {
      if (this._isSessionReplayOff()) {
        return {
          ...EMPTY_SESSION_REPLAY_DEBUG_PROPERTIES,
          $recording_status: 'disabled',
          $sdk_debug_pending_queue_size: this._pendingQueueSize(),
        }
      }
      const sessionStart = this.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)
      const hasSessionStart = typeof sessionStart === 'number' && sessionStart > 0
      const platformOS = getPlatformOS()
      const hasNativeReplay = !!OptionalReactNativePlugin && (platformOS === 'ios' || platformOS === 'android')
      // A manual startSessionRecording() brings native replay up without the option, so the
      // trigger keys follow the initialized state as well.
      const replayEnabled =
        this._isEnableSessionReplay() ||
        this._sessionReplayNativeInitialized ||
        !!this._manualRecordingStartRequest?.pending
      // Native's replay state is authoritative once known; JS only knows whether it asked
      // native to start. Trigger and capture-mode keys stay JS-owned even when native has a map.
      const cached = this._nativeSessionReplayDebugProperties
      const native = typeof cached?.['$recording_status'] === 'string' ? cached : undefined
      const nativeHoldReason = native?.['$sdk_debug_replay_flush_hold_reason']
      const nativeBufferLength = native?.['$sdk_debug_replay_internal_buffer_length']

      let eventTriggerStatus: SessionReplayTriggerStatus | undefined
      let linkedFlagTriggerStatus: SessionReplayTriggerStatus | undefined
      let pendingTriggerConditions: string[] | undefined
      if (replayEnabled && hasNativeReplay) {
        const sessionId = this.getPersistedProperty<string>(PostHogPersistedProperty.SessionId) ?? ''
        eventTriggerStatus =
          this._sessionReplayEventTriggers.length === 0
            ? 'trigger_disabled'
            : this._isEventTriggerActivatedForSession(sessionId)
              ? 'trigger_activated'
              : 'trigger_pending'
        const sessionReplay = (this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) ?? {}) as {
          [key: string]: JsonType
        }
        // v2 trigger groups replace the flat linked flag, as they do the flat event triggers
        // (cleared on evaluation), so a leftover flat key is not a pending condition.
        linkedFlagTriggerStatus =
          this._sessionReplayTriggerGroups !== null
            ? 'trigger_disabled'
            : this._linkedFlagTriggerStatus(
                sessionReplay['linkedFlag'],
                (this.getKnownFeatureFlags() ?? {}) as { [key: string]: FeatureFlagValue }
              ).status
        // Under v2 the pending trigger group legs replace the v1 conditions.
        const pending =
          this._sessionReplayTriggerGroups !== null
            ? this._triggerGroupsEvaluator.pendingConditions(sessionId, this.getKnownFeatureFlags())
            : [
                eventTriggerStatus === 'trigger_pending' ? 'event_trigger' : undefined,
                linkedFlagTriggerStatus === 'trigger_pending' ? 'linked_flag' : undefined,
              ].filter((condition): condition is string => condition !== undefined)
        pendingTriggerConditions = pending.length > 0 ? pending : undefined
      }

      return {
        ...EMPTY_SESSION_REPLAY_DEBUG_PROPERTIES,
        $recording_status: native
          ? (native['$recording_status'] as string)
          : this._sessionReplayRecordingActive === true
            ? 'active'
            : 'disabled',
        $sdk_debug_session_start: hasSessionStart ? sessionStart : undefined,
        $sdk_debug_pending_queue_size: this._pendingQueueSize(),
        $sdk_debug_replay_capture_mode: hasNativeReplay ? 'screenshot' : undefined,
        $sdk_debug_replay_event_trigger_status: eventTriggerStatus,
        $sdk_debug_replay_linked_flag_trigger_status: linkedFlagTriggerStatus,
        $sdk_debug_replay_pending_trigger_conditions: pendingTriggerConditions,
        $sdk_debug_replay_flush_hold_reason: typeof nativeHoldReason === 'string' ? nativeHoldReason : undefined,
        $sdk_debug_replay_internal_buffer_length:
          typeof nativeBufferLength === 'number' ? nativeBufferLength : undefined,
      }
    } catch (e) {
      return {
        ...EMPTY_SESSION_REPLAY_DEBUG_PROPERTIES,
        $sdk_debug_pending_queue_size: this._pendingQueueSize(),
        $sdk_debug_error_capturing_properties: String(e),
      }
    }
  }

  // Read apart from the replay keys so a failure building those still reports the queue depth.
  // Below flushAt the queue is ordinary batching, so the depth is only reported once it backs up.
  private _pendingQueueSize(): number | undefined {
    try {
      const queue = this.getPersistedProperty<unknown[]>(PostHogPersistedProperty.Queue)
      const depth = Array.isArray(queue) ? queue.length : 0
      return depth > 0 && depth >= this.flushAt ? depth : undefined
    } catch {
      return undefined
    }
  }

  // A refresh still waiting its turn on the native chain covers any request made meanwhile;
  // one already in flight does not, since a state change during the call must be re-read.
  private _refreshNativeSessionReplayDebugProperties(): void {
    if (!OptionalReactNativePlugin || this._nativeSessionReplayDebugRefreshQueued) {
      return
    }
    this._nativeSessionReplayDebugRefreshQueued = true
    let started = false
    void this._enqueueNative(
      'getSessionReplayDebugProperties',
      async (plugin) => {
        started = true
        this._nativeSessionReplayDebugRefreshQueued = false
        const generation = this._nativeSessionReplayDebugGeneration
        try {
          const map = await plugin.getSessionReplayDebugProperties()
          // A map without a status (Android before the integration exists, or after a failed
          // read) keeps the cached one, so it can't erase a provisional start or stop. The
          // capture-path interval keeps retrying until native answers.
          if (
            generation === this._nativeSessionReplayDebugGeneration &&
            isObject(map) &&
            typeof map['$recording_status'] === 'string'
          ) {
            this._nativeSessionReplayDebugProperties = map as { [key: string]: JsonType }
          }
        } finally {
          // A failed read is throttled like a successful one, or every capture past the
          // interval would hit the bridge again while native is down.
          if (generation === this._nativeSessionReplayDebugGeneration) {
            this._nativeSessionReplayDebugRefreshedAt = Date.now()
          }
        }
      },
      false
    ).finally(() => {
      // Only an entry the chain skipped (disabled, web, native not set up) still owns the flag.
      if (!started) {
        this._nativeSessionReplayDebugRefreshQueued = false
      }
    })
  }

  // `disabled` is re-read too while replay is on: native re-samples on its own session
  // rotation and can start recording without any JS-visible event. So is a map without a
  // status, which Android returns when the read fails or replay is not set up yet.
  private _refreshStaleNativeStatus(): void {
    const status = this._nativeSessionReplayDebugProperties?.['$recording_status']
    const replayOn = this._isEnableSessionReplay() && this._sessionReplayNativeInitialized
    const stale = status === 'buffering' || status === 'active' || replayOn
    if (stale && Date.now() - this._nativeSessionReplayDebugRefreshedAt >= NATIVE_REPLAY_STATUS_REFRESH_INTERVAL_MS) {
      this._refreshNativeSessionReplayDebugProperties()
    }
  }

  // A capture between the state change and the refresh landing must not see the stale map.
  // `provisional` stands in until the refresh lands, for a state the caller already knows
  // (a stop that succeeded is `disabled`, a start mirrors `isEnabled()`); without it
  // JS-derived values fill the gap.
  private _invalidateNativeSessionReplayDebugProperties(provisional?: { [key: string]: JsonType }): void {
    this._nativeSessionReplayDebugProperties = provisional
    this._nativeSessionReplayDebugGeneration++
    this._refreshNativeSessionReplayDebugProperties()
  }

  private _linkedFlagTriggerStatus(
    linkedFlag: JsonType | undefined,
    featureFlags: { [key: string]: FeatureFlagValue }
  ): { status: SessionReplayTriggerStatus; message: string } {
    if (typeof linkedFlag === 'string') {
      const value = featureFlags[linkedFlag]
      let matched: boolean
      if (typeof value === 'boolean') {
        matched = value
      } else if (typeof value === 'string') {
        // if its a multi-variant flag linked to "any"
        matched = true
      } else {
        // disable recording if the flag does not exist/quota limited
        matched = false
      }
      return {
        status: matched ? 'trigger_activated' : 'trigger_pending',
        message: `Session replay '${linkedFlag}' linked flag value: '${value}'`,
      }
    }
    if (linkedFlag && typeof linkedFlag === 'object') {
      const linked = linkedFlag as { [key: string]: JsonType }
      const flag = linked['flag'] as string | undefined
      const variant = linked['variant'] as string | undefined
      if (flag && variant) {
        const value = featureFlags[flag]
        return {
          status: value === variant ? 'trigger_activated' : 'trigger_pending',
          message: `Session replay '${flag}' linked flag variant '${variant}' and value '${value}'`,
        }
      }
      // disable recording if the flag does not exist/quota limited
      return {
        status: 'trigger_pending',
        message: `Session replay '${flag}' linked flag variant: '${variant}' does not exist/quota limited.`,
      }
    }
    return { status: 'trigger_disabled', message: 'Session replay has no cached linkedFlag.' }
  }

  getSurveyDisplayLanguageOverride(): string | null {
    return this._overrideDisplayLanguage
  }

  /**
   * Sets the `$app_language` property: the language your app displays, sent with every event.
   *
   * Default: not set, so events carry no `$app_language`. React Native apps usually translate in
   * JavaScript (for example with i18next), which the SDK can't see, so call this at startup and
   * whenever the language changes. Compare `$locale`, which is the device language.
   *
   * The value is kept in memory only and survives `reset()`. A `$app_language` you `register()`
   * wins over it. With `@posthog/react-native-plugin` 3.0 or later, events the native SDK
   * captures itself, such as crashes and push opens, carry it too. Call it right after creating
   * the client so a push open that launched the app carries it as well.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * // With i18next or react-i18next
   * posthog.setAppLanguage(i18n.resolvedLanguage)
   * i18n.on('languageChanged', (language) => posthog.setAppLanguage(language))
   *
   * // Your own language setting
   * posthog.setAppLanguage(settings.language) // at startup
   * posthog.setAppLanguage('de') // when the user picks German
   * ```
   *
   * @public
   *
   * @param language A BCP 47 language tag, such as `de` or `pt-BR`. `_` is replaced with `-`.
   *   Pass `null` or an empty string to stop sending it.
   */
  setAppLanguage(language: string | null): void {
    const normalized = typeof language === 'string' ? language.trim().replace(/_/g, '-') : ''
    this._appLanguage = normalized || undefined
    void this._enqueueNative('setAppLanguage', (plugin) => plugin.setAppLanguage(this._appLanguage ?? null))
  }

  /**
   * Registers super properties that are sent with every event.
   *
   * Super properties are properties associated with events that are set once and then sent with every capture call.
   * They persist across sessions and are stored locally. A registered `$process_person_profile` is left off
   * `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` and `$set_once` events.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * // register super properties
   * posthog.register({
   *     'icecream pref': 'vanilla',
   *     team_id: 22,
   * })
   * ```
   *
   * @public
   *
   * @param properties An associative array of properties to store about the user
   */
  register(properties: PostHogEventProperties): Promise<void> {
    return super.register(properties)
  }

  /**
   * Removes a super property so it won't be sent with future events.
   *
   * Super Properties are persisted across sessions so you have to explicitly remove them if they are no longer relevant.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * // remove a super property
   * posthog.unregister('icecream pref')
   * ```
   *
   * @public
   *
   * @param property The name of the super property to remove
   */
  unregister(property: string): Promise<void> {
    return super.unregister(property)
  }

  /**
   * Resets the user's ID and anonymous ID after logout.
   *
   * To reset the user's ID and anonymous ID, call reset. Usually you would do this right after the user logs out.
   * This also clears all stored super properties and more.
   *
   * By default (when `propertiesToKeep` is not provided), the app lifecycle properties
   * (`InstalledAppBuild` and `InstalledAppVersion`) are automatically preserved to prevent
   * duplicate "Application Installed" events on the next app launch.
   *
   * If you pass `propertiesToKeep` explicitly, only the properties you specify will be preserved.
   * To keep the default app lifecycle behavior, include `PostHogPersistedProperty.InstalledAppBuild`
   * and `PostHogPersistedProperty.InstalledAppVersion` in your array.
   *
   * Note: The event queue (`PostHogPersistedProperty.Queue`) and logs queue
   * (`PostHogPersistedProperty.LogsQueue`) are always preserved regardless of
   * what is passed in `propertiesToKeep`, to ensure in-flight data is not lost.
   *
   * A start that trigger groups hold, one still waiting for the first remote config, and a recording
   * the app started that the groups paused are kept and re-gated for the new session.
   *
   * The project-level remote config (`PostHogPersistedProperty.RemoteConfig`,
   * `PostHogPersistedProperty.SessionReplay`, `PostHogPersistedProperty.Surveys`) is also
   * always preserved — it is not user data — so session replay and surveys keep working
   * after an identity change. The user-specific survey state (`SurveysSeen`,
   * `SurveyLastSeenDate`) is still cleared.
   *
   * {@label Identification}
   *
   * @example
   * ```js
   * // reset after logout (preserves app lifecycle properties by default)
   * posthog.reset()
   * ```
   *
   * @example
   * ```js
   * // reset but keep app lifecycle properties
   * posthog.reset([
   *   PostHogPersistedProperty.InstalledAppBuild,
   *   PostHogPersistedProperty.InstalledAppVersion,
   * ])
   * ```
   *
   * @param propertiesToKeep - Optional array of persisted properties to preserve during reset.
   *   When not provided, app lifecycle and device bucketing properties are automatically preserved.
   *   When provided, only the specified properties are preserved.
   *   The event queue and logs queue are always preserved regardless.
   *
   * @public
   */
  reset(propertiesToKeep?: PostHogPersistedProperty[]): void {
    // The previous user's flags are no longer current, so late listeners wait for the next load.
    this._featureFlagsLoaded = false
    // When propertiesToKeep is not explicitly provided, automatically preserve app lifecycle
    // properties and device_id to prevent duplicate "Application Installed" events and
    // to maintain stable feature flag bucketing across identity changes.
    const effectivePropertiesToKeep = propertiesToKeep ?? [
      PostHogPersistedProperty.InstalledAppBuild,
      PostHogPersistedProperty.InstalledAppVersion,
      PostHogPersistedProperty.DeviceId,
    ]

    // A start the groups hold, or one still waiting on the first config, is the app's intent, which
    // only a stop ends, so it carries over and is re-gated for the next user's session. posthog-ios
    // likewise keeps an explicit start across reset(), through its installed replay integration.
    const request = this._manualRecordingStartRequest
    const heldStart = request?.appRecording === true || (request?.pending === true && request.heldByGroups === true)
    const waitingStart = !heldStart && request?.pending === true && request.awaitReplayConfig === true
    // Cancel before super.reset() emits flags for the next, anonymous user.
    this._cancelManualRecordingStart()
    this._cancelAutomaticStartRetry()
    const networkCapture = this._replayNetworkCapture
    const lifecycleToken = networkCapture?.onReset()
    // The persisted activation is wiped below; the in-memory evaluator must drop its copy too,
    // or a session id kept via propertiesToKeep would carry one user's activated groups forward.
    this._triggerGroupsEvaluator.clearActivation()
    const wasOptedOut = this.optedOut

    // RemoteConfig, SessionReplay, and Surveys are project-level config, not user data:
    // always preserve them so replay can re-arm against the new user's flags. The
    // user-specific survey state (SurveysSeen, SurveyLastSeenDate) is still cleared.
    // Do NOT keep SessionReplayEventTriggerActivatedSession or SessionReplayTriggerGroupsActivation:
    // they are user-session state, so the base reset() must clear them to stop one user's
    // activation leaking into the next.
    // PushRegistered is device-level subscription state, not user data: native reset()
    // re-binds the subscription rather than deleting it, so the device stays registered.
    super.reset([
      PostHogPersistedProperty.RemoteConfig,
      PostHogPersistedProperty.SessionReplay,
      PostHogPersistedProperty.Surveys,
      PostHogPersistedProperty.PushRegistered,
      ...effectivePropertiesToKeep,
    ])
    if (heldStart) {
      this._manualRecordingStartRequest = {
        startOrder: request.startOrder,
        pending: true,
        retryCount: 0,
        resumeCurrent: true,
        appRecording: request.appRecording,
        heldByGroups: true,
      }
    } else if (waitingStart) {
      this._manualRecordingStartRequest = {
        startOrder: request.startOrder,
        pending: true,
        retryCount: 0,
        resumeCurrent: true,
        awaitReplayConfig: true,
        awaitEventTrigger: request.awaitEventTrigger,
      }
    }

    if (this._setDefaultPersonProperties) {
      // Reset reloads flags asyncrhonously, but doesn't wait for it.
      // As a result, we can synchronously set the default person properties without
      // reloading, and allow the super.reset() call to reload the flags.
      this._setDefaultPersonPropertiesForFlags(false)
    }

    // Native holds its own identity and a registered push token is bound to it, so without this
    // Workflows keep delivering to the logged-out user. identify() only writes native
    // preferences; reset() is what unregisters and re-registers the subscription.
    if (OptionalReactNativePlugin) {
      // Ids are read at dispatch, not here: a same-tick identify() shares this queue and
      // lands after, so native must converge on whichever identity is current by then.
      void this._enqueueNative(
        'reset',
        async (plugin) => {
          await plugin.reset(String(this.getDistinctId()), String(this.getAnonymousId()))
        },
        // Boot native when a manual register persisted a subscription; skipping the rebind
        // would leave Workflows targeting the pre-reset identity.
        this.getPersistedProperty(PostHogPersistedProperty.PushRegistered) === true
      ).then(() => this._settleReplayNetworkLifecycle(networkCapture, lifecycleToken))
    }
    // The minimum stays until the post-reset evaluation: lowering it while recording would release the held buffer.
    // super.reset() started a new session; move native onto it before replay restarts, as optIn() does.
    if (this._isInitialized && wasOptedOut && !this.optedOut && this._sessionReplayWanted) {
      try {
        this._rotateReplaySession()
      } catch (e) {
        this._logger.error(`Failed to rotate sessionId: ${e}.`)
      }
    }
    // super.reset() cleared the persisted opt-out, but native keeps its own copy and would
    // stay opted out for the rest of the process.
    const nativeOptIn = this._propagateNativeOptOut()
    // Clearing the opt-out opts native back in, and posthog-ios optIn() restarts the recorder,
    // so re-evaluate replay as optIn() does.
    if (this._isInitialized && wasOptedOut && !this.optedOut) {
      void this._evaluateSessionReplayAfterOptIn(nativeOptIn)
    }

    // Logout must be durable so a crash in the debounce window can't resurface the previous user.
    void this._eventsStorage.waitForPersist()
  }

  /**
   * Helper to extract and set default person properties from app properties
   *
   * @private
   *
   * @param reloadFeatureFlags Whether to reload feature flags after setting the properties. Defaults to true.
   */
  private _setDefaultPersonPropertiesForFlags(reloadFeatureFlags = true): void {
    const defaultProps: Record<string, JsonType> = {}
    const relevantKeys = [
      '$app_version',
      '$app_build',
      '$app_namespace',
      '$os_name',
      '$os_version',
      '$device_type',
    ] as const

    relevantKeys.forEach((key) => {
      const value = this._appProperties[key]
      if (value !== null && value !== undefined) {
        defaultProps[key] = value
      }
    })

    const commonProps = this.getCommonEventProperties()
    if (commonProps.$lib) {
      defaultProps.$lib = commonProps.$lib
    }
    if (commonProps.$lib_version) {
      defaultProps.$lib_version = commonProps.$lib_version
    }

    if (Object.keys(defaultProps).length > 0) {
      this.setPersonPropertiesForFlags(defaultProps, reloadFeatureFlags)
    }
  }

  /**
   * Manually flushes the event queue.
   *
   * You can set the number of events in the configuration that should queue before flushing.
   * Setting this to 1 will send events immediately and will use more battery. This is set to 20 by default.
   * You can also manually flush the queue. If a flush is already in progress it returns a promise for the existing flush.
   *
   * Note: this drains the **events** pipeline only. Logs are flushed via
   * {@link flushLogs}, and {@link shutdown} drains both before terminating.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * // manually flush the queue
   * await posthog.flush()
   * ```
   *
   * @see flushLogs
   * @public
   *
   * @returns Promise that resolves when the flush is complete. Events PostHog didn't accept for now,
   * such as after a network error or a `503`, stay queued and are sent again after a wait; a flush
   * during that wait resolves without sending. Events PostHog dropped, such as after a `400` or `401`,
   * are reported on `posthog.on('error')`. The promise resolves in all these cases.
   */
  flush(): Promise<void> {
    // Signal both lanes before waiting on either.
    // Waits for initialization so AI events captured before it are queued first.
    const aiFlush =
      this.isDisabled || this._shuttingDown ? Promise.resolve() : this._initPromise.then(() => this._aiLane.flush())
    return Promise.all([super.flush(), aiFlush]).then(() => undefined)
  }

  // Analytics timer and flushAt flushes; the AI lane runs its own, which respect its resend wait.
  protected flushAutomatic(): Promise<void> {
    return super.flush()
  }

  /**
   * Captures an AI observability event, such as `$ai_generation`, `$ai_span`, `$ai_trace` or
   * `$ai_embedding`, and sends it to PostHog's AI endpoint (`/i/v1/ai/events`), which accepts much
   * larger events than {@link PostHog.capture}.
   *
   * Takes the same arguments as `capture()` and goes through the same `before_send`. The event is
   * queued separately from other events. The SDK doesn't redact or truncate prompts, outputs or media,
   * but an event over the limit (your project's cap, or a lower `captureAiMaxEventBytes`) is sent without
   * `$ai_input`, `$ai_output`, `$ai_output_choices`, `$ai_input_state`, `$ai_output_state` and
   * `$ai_tools`, and one still over it is dropped. An event PostHog refuses as too large is sent once
   * more without them. PostHog drops an event sent here whose name doesn't start with `$ai_`.
   * `capture()` never sends events here, even ones named `$ai_*`.
   *
   * AI events use `flushAt`, `maxBatchSize` and `flushInterval` like other events, and
   * `captureAiCompression`, `captureAiMaxQueueSize` and `captureAiRequestTimeoutMs` instead of the analytics
   * settings. Requests carry up to about 5 MiB of events, and the SDK sends as soon as that much is
   * queued. Up to 50 MiB of AI events are kept; beyond that, the oldest are dropped.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * posthog.captureAi('$ai_generation', {
   *   $ai_trace_id: traceId,
   *   $ai_model: 'gpt-4o',
   *   $ai_provider: 'openai',
   * })
   * ```
   *
   * @public
   *
   * @param event The AI event name, such as `$ai_generation`
   * @param properties Properties attached only to this event
   * @param options Same options as `capture()`
   * @returns The event's UUID, or `undefined` if it wasn't queued: the SDK is disabled, opted out or
   * shut down, the name is empty, `before_send` dropped it, or it's over the limit even without its AI content. Before the SDK
   * finishes initializing it returns the UUID, and those checks run once initialization completes.
   */
  captureAi(event: string, properties?: PostHogEventProperties, options?: PostHogCaptureOptions): string | undefined {
    // Before initialization, consent isn't loaded yet; the lane checks it once initialization completes.
    if (this.isDisabled || this._shuttingDown || (this._isInitialized && this.optedOut)) {
      return undefined
    }
    if (typeof event !== 'string' || event === '') {
      this._logger.warn('captureAi() needs a non-empty event name; the event was not captured.')
      return undefined
    }
    if (!event.startsWith('$ai_')) {
      this._logger.debug(`captureAi() called with non-AI event "${event}"; PostHog drops it on the AI endpoint.`)
    }
    const uuid = (typeof options?.uuid === 'string' ? canonicalizeUuid(options.uuid) : undefined) ?? eventUuidv7()
    const initialized = this._isInitialized
    const admission: { uuid?: string } = {}
    const aiOptions: CaptureAiOptions = { ...options, uuid, _captureAi: true, _admission: admission }
    this.capture(event, properties, aiOptions)
    return initialized ? admission.uuid : uuid
  }

  /**
   * Capture written user feedback for a LLM trace, as an `$ai_feedback` event sent with
   * {@link PostHog.captureAi}. Numeric values are converted to strings.
   *
   * {@label LLM analytics}
   *
   * @public
   *
   * @param traceId The trace ID to capture feedback for.
   * @param userFeedback The feedback to capture.
   */
  captureTraceFeedback(traceId: string | number, userFeedback: string): void {
    this.captureAi('$ai_feedback', {
      $ai_feedback_text: userFeedback,
      $ai_trace_id: String(traceId),
    })
  }

  /**
   * Capture a metric for a LLM trace, as an `$ai_metric` event sent with {@link PostHog.captureAi}.
   * Numeric values are converted to strings.
   *
   * {@label LLM analytics}
   *
   * @public
   *
   * @param traceId The trace ID to capture the metric for.
   * @param metricName The name of the metric to capture.
   * @param metricValue The value of the metric to capture.
   */
  captureTraceMetric(traceId: string | number, metricName: string, metricValue: string | number | boolean): void {
    this.captureAi('$ai_metric', {
      $ai_metric_name: metricName,
      $ai_metric_value: String(metricValue),
      $ai_trace_id: String(traceId),
    })
  }

  /**
   * Captures a structured log record and sends it to PostHog's logs product
   * (`/i/v1/logs`). Low-level primitive — most callers will prefer
   * `posthog.logger.info(...)` / `.warn(...)` / `.error(...)` etc., which
   * wrap this with a level pre-set.
   *
   * Records are buffered per-session, rate-limited, batched into OTLP
   * payloads, and flushed on a timer, on AppState change, or when the
   * buffer reaches capacity. Configure flush cadence, rate cap, and a
   * `beforeSend` filter via the `logs` option on `new PostHog(...)`.
   *
   * Note — naming collision: `posthog.captureLog()` (this method) is the
   * **logs product** API. There is also a separate, pre-existing
   * `sessionReplayConfig.captureLog` boolean that controls whether
   * **session replay** records the device's `console.*` output. The two
   * are unrelated: this method emits structured records to the logs
   * pipeline regardless of whether session replay is on.
   *
   * {@label Capture}
   *
   * @example
   * ```ts
   * posthog.captureLog({
   *   body: 'checkout completed',
   *   level: 'info',
   *   attributes: { order_id: 'ord_789', amount_cents: 4999 },
   * })
   * ```
   *
   * @public
   *
   * @param options Log record. `body` is required; `level` defaults to
   *   `'info'`. `attributes` are attached as OTLP key-value attributes
   *   and will override auto-populated ones (distinctId, sessionId) on
   *   key conflict.
   */
  captureLog(options: CaptureLogOptions): void {
    this._logs.captureLog(options)
  }

  /**
   * Manually flushes the logs queue.
   *
   * Logs flush automatically on a timer, when the buffer fills, or on
   * AppState change — most apps never need to call this. Use it when you
   * want a synchronous-style hand-off (e.g. before navigating away from a
   * critical screen, in a custom crash handler, or while testing locally).
   *
   * If a flush is already in progress, both callers join the same in-flight
   * promise — no double-send.
   *
   * Note: this drains the **logs** pipeline only. Events are flushed via
   * {@link flush}, and {@link shutdown} drains both before terminating.
   *
   * {@label Capture}
   *
   * @example
   * ```ts
   * await posthog.flushLogs()
   * ```
   *
   * @see flush
   * @public
   *
   * @returns Promise that resolves when the flush is complete.
   */
  flushLogs(): Promise<void> {
    return this._logs.flush()
  }

  private _captureLogger?: CaptureLogger

  /**
   * Convenience per-level logger. Each method is shorthand for
   * `posthog.captureLog({ body, level, attributes })`. Lazily constructed
   * on first access, then reused.
   *
   * {@label Capture}
   *
   * @example
   * ```ts
   * posthog.logger.info('checkout completed', { order_id: 'ord_789' })
   * posthog.logger.error('payment failed', { code: 'E001' })
   * ```
   *
   * @public
   */
  get logger(): CaptureLogger {
    if (!this._captureLogger) {
      this._captureLogger = {
        trace: (body, attributes) => this.captureLog({ body, level: 'trace', attributes }),
        debug: (body, attributes) => this.captureLog({ body, level: 'debug', attributes }),
        info: (body, attributes) => this.captureLog({ body, level: 'info', attributes }),
        warn: (body, attributes) => this.captureLog({ body, level: 'warn', attributes }),
        error: (body, attributes) => this.captureLog({ body, level: 'error', attributes }),
        fatal: (body, attributes) => this.captureLog({ body, level: 'fatal', attributes }),
      }
    }
    return this._captureLogger
  }

  /**
   * Opts the user in to data capture.
   *
   * By default, PostHog has tracking enabled unless it is forcefully disabled by default using the option { defaultOptIn: false }.
   * Once this has been called it is persisted and will be respected until optOut is called again or the reset function is called.
   * When opting in after an opt-out, session replay restarts in a new session if the app wanted it on at opt-out: `enableSessionReplay` is on, or the app called `startSessionRecording()`, and the app has not called `stopSessionRecording()` since. This holds even if replay was not recording at opt-out, for example while it waited for the linked flag or an event trigger. The linked flag, sampling and event triggers apply to the restart as usual. The promise resolves once session replay has been re-evaluated. A `startSessionRecording()` or `stopSessionRecording()` call made while opted out does not change this; to keep replay stopped, call `stopSessionRecording()` before `optOut()` or after `optIn()`.
   *
   * {@label Privacy}
   *
   * @example
   * ```js
   * // opt in to tracking
   * posthog.optIn()
   * ```
   *
   * @public
   */
  optIn(): Promise<void> {
    const wasOptedOut = this.optedOut
    this._replayNetworkCapture?.onOptIn(wasOptedOut)
    // Consent must be durable. See reset()/identify().
    const result = super.optIn()
    void this._eventsStorage.waitForPersist()
    // Rotate before native opts in, so the first frames of the recorder posthog-ios optIn() restarts,
    // and events captured right after an unawaited optIn(), land in the new session.
    if (this._isInitialized && wasOptedOut && !this.optedOut && this._sessionReplayWanted) {
      try {
        this._rotateReplaySession()
      } catch (e) {
        this._logger.error(`Failed to rotate sessionId: ${e}.`)
      }
    }
    // Native re-arms push on opt-in (iOS reinstalls its integrations, Android resumes deferred
    // work on the next flush), so the token unregistered by optOut() comes back without a restart.
    const nativeOptIn = this._propagateNativeOptOut()
    // Replay was stopped at opt-out; re-evaluate it. Before initialization
    // there is nothing to restart, because startup evaluates replay against the saved consent.
    // Waits for native opt-in, because posthog-ios ignores a start while it is opted out.
    if (this._isInitialized && wasOptedOut) {
      const replay = this._evaluateSessionReplayAfterOptIn(Promise.all([result, nativeOptIn]))
      return Promise.all([result, replay]).then(() => undefined)
    }
    return result
  }

  private _evaluateSessionReplayAfterOptIn(optedIn: Promise<unknown>): Promise<void> {
    const replay = optedIn
      .then(() => this._evaluateAndStartSessionReplay(undefined, true))
      .catch(() => {})
      .then(() => {
        if (this._replayOptIn === replay) {
          this._replayOptIn = undefined
        }
      })
    this._replayOptIn = replay
    return replay
  }

  /**
   * Opts the user out of data capture.
   *
   * You can completely opt-out users from data capture. Once this has been called it is persisted and will be respected until optIn is called again or the reset function is called.
   * The promise resolves once session replay has stopped.
   *
   * {@label Privacy}
   *
   * @example
   * ```js
   * // opt out of tracking
   * posthog.optOut()
   * ```
   *
   * @public
   */
  optOut(): Promise<void> {
    this._cancelManualRecordingStart()
    this._cancelAutomaticStartRetry()
    const networkCapture = this._replayNetworkCapture
    const lifecycleToken = networkCapture?.onOptOut()
    // Consent must be durable. See reset()/identify().
    const coreOptOut = super.optOut()
    this._sessionReplayStartedByApp = false
    this._triggerGroupsEvaluator.forgetScreen()
    // Stop recording when consent is withdrawn, not just drop what it captures afterwards.
    const replayStop = this._isInitialized
      ? coreOptOut.then(() => this._evaluateAndStartSessionReplay()).catch(() => {})
      : Promise.resolve()
    const persistOptOut = (): Promise<void> => {
      this.setPersistedProperty(PostHogPersistedProperty.SurveysInProgress, null)
      return this._eventsStorage.waitForPersist()
    }
    const result = Promise.all([
      coreOptOut,
      replayStop,
      this._isInitialized ? persistOptOut() : this._initPromise.then(persistOptOut),
    ]).then(() => undefined)
    // A fatal exception captured before this point lives in the native SDK's own queue, so
    // there is nothing left on the JS side to clear. _propagateNativeOptOut() below stops
    // native capturing anything further.
    //
    // NOTE: neither native SDK drops what its queue already holds on optOut(), so an
    // exception captured while opted in can still be delivered after consent is withdrawn.
    // The JS journal this replaced rotated a generation to prevent exactly that. Delivery
    // usually happens on the relaunch flush, before a user can opt out, but the guarantee
    // is weaker than it was.
    // A device token registered before opt-out would otherwise survive consent withdrawal: the
    // native subscription handler keeps its own persisted record and retry loop. unregister is
    // deliberately allowed while opted out.
    // Native gates unregister sends on its own opt-out flag, so the unregister has to reach
    // native first; both share _nativeChain, so enqueueing it first is the ordering. A DELETE
    // that still loses the race natively is persisted there and replayed after opt-in.
    if (OptionalReactNativePlugin?.unregisterPushNotificationToken) {
      void this.unregisterPushNotificationToken()
    }
    void this._propagateNativeOptOut(networkCapture, lifecycleToken)
    return result
  }

  // Native persists its own consent flag and only reads the JS one at setup(), so runtime
  // changes must cross the bridge or native's automatic push registration keeps running on
  // its setup-time snapshot (e.g. re-registering an OS-refreshed token after optOut()).
  private _propagateNativeOptOut(networkCapture?: PostHogReplayNetworkCapture, lifecycleToken?: number): Promise<void> {
    if (!OptionalReactNativePlugin) {
      return Promise.resolve()
    }
    // Consent is read at dispatch, so two queued writes converge on the current value however
    // they interleave — an unawaited optOut()/optIn() pair cannot strand native opted out.
    // An opt-out reaches native set up before JS even when this client didn't adopt it, such as
    // when another project's client took native first or shutdown() came before adoption.
    const sent = this._enqueueNative(
      'setOptOut',
      async (plugin) => {
        await plugin.setOptOut(this.optedOut)
      },
      false,
      () => this.optedOut && this._nativeSetUpBeforeJs
    ).then(() => this._settleReplayNetworkLifecycle(networkCapture, lifecycleToken))
    // Nothing runs setup() while opted out, so consent granted at runtime has no native
    // instance to land on. The predicate is false when opted out, so optOut() self-excludes.
    if (this._isPushNativeEnabled(this._sessionReplayOptions)) {
      void this._ensureNativeInitialized()
    }
    return sent
  }

  /**
   * Checks if a feature flag is enabled for the current user.
   *
   * Returns `true` when the flag evaluates on and `false` when it evaluates off. When no evaluation is
   * available, such as before flags load, after a failed first load, or for a key that isn't in the loaded
   * flags, it returns `defaultValue`, or `false` when you don't pass one. Use `getFeatureFlagResult()` to
   * tell an unavailable key from a conclusive off result.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // check if feature flag is enabled
   * const isEnabled = posthog.isFeatureEnabled('key-for-your-boolean-flag')
   * ```
   *
   * @example
   * ```js
   * // fall back to true while flags are not loaded
   * const isEnabled = posthog.isFeatureEnabled('key-for-your-boolean-flag', { defaultValue: true })
   * ```
   *
   * @public
   *
   * @param key The feature flag key
   * @param options Optional per-call settings
   * @returns True if the flag evaluates on, false if it evaluates off, or `defaultValue` (`false` unless given) if no evaluation is available
   */
  isFeatureEnabled(key: string, options?: PostHogIsFeatureEnabledOptions): boolean {
    return super.isFeatureEnabled(key, { ...options, defaultValue: options?.defaultValue ?? false })
  }

  /**
   * Gets the value of a feature flag for the current user.
   *
   * Returns `true` or `false` for an evaluated boolean flag and a string for a multivariate flag.
   * Returns `undefined` when no evaluation is available, such as before flags load, after a failed
   * first load, or for a key that isn't in the loaded flags.
   *
   * Globally inactive flags are omitted from remote responses, so they read as `undefined` rather
   * than `false`.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // get feature flag value
   * const value = posthog.getFeatureFlag('key-for-your-boolean-flag')
   * ```
   *
   * @public
   *
   * @param key The feature flag key
   * @param options Optional per-call settings
   * @returns The current feature flag value, or undefined if no evaluation is available
   */
  getFeatureFlag(key: string, options?: PostHogFeatureFlagOptions): boolean | string | undefined {
    return super.getFeatureFlag(key, options)
  }

  /**
   * Gets the evaluation result for a feature flag: whether it's enabled, its variant, and its payload.
   *
   * `enabled: false` is a conclusive off result; `undefined` means no evaluation is available for the key.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * const result = posthog.getFeatureFlagResult('key-for-your-multivariate-flag')
   * const payload = result?.payload
   * ```
   *
   * @public
   *
   * @param key The feature flag key
   * @param options Optional per-call settings
   * @returns The flag's evaluation result, or undefined if none is available
   */
  getFeatureFlagResult(key: string, options?: PostHogFeatureFlagOptions): FeatureFlagResult | undefined {
    return super.getFeatureFlagResult(key, options)
  }

  /**
   * Captures a `$feature_view` event when the user sees the feature behind a feature flag.
   *
   * The event carries `feature_flag` and, for multivariate flags, `feature_flag_variant`, and sets the
   * person property `$feature_view/<flag>` to the variant. Without `flagVariant`, the SDK reads the flag's
   * current value without capturing `$feature_flag_called`, and skips the event when the flag has no value.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * posthog.captureFeatureView('new-checkout')
   * ```
   *
   * @public
   *
   * @param flag The feature flag key
   * @param flagVariant The variant the user saw. Defaults to the flag's current value.
   */
  captureFeatureView(flag: string, flagVariant?: string): void {
    this._captureFeatureEvent('$feature_view', flag, flagVariant)
  }

  /**
   * Captures a `$feature_interaction` event when the user interacts with the feature behind a feature flag.
   *
   * The event carries `feature_flag` and, for multivariate flags, `feature_flag_variant`, and sets the
   * person property `$feature_interaction/<flag>` to the variant. Without `flagVariant`, the SDK reads the
   * flag's current value without capturing `$feature_flag_called`, and skips the event when the flag has no value.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * <Button onPress={() => posthog.captureFeatureInteraction('new-checkout')} title="Checkout" />
   * ```
   *
   * @public
   *
   * @param flag The feature flag key
   * @param flagVariant The variant the user interacted with. Defaults to the flag's current value.
   */
  captureFeatureInteraction(flag: string, flagVariant?: string): void {
    this._captureFeatureEvent('$feature_interaction', flag, flagVariant)
  }

  private _captureFeatureEvent(
    event: '$feature_view' | '$feature_interaction',
    flag: string,
    flagVariant: string | undefined
  ): void {
    // Runs once storage has loaded, so a call during startup reads the persisted or bootstrapped flags.
    this.wrap(() => {
      const variant = flagVariant ?? this.getFeatureFlag(flag, { sendFeatureFlagEvent: false })
      if (variant === undefined) {
        this._logger.info(`Skipping ${event} for flag "${flag}": the flag has no value.`)
        return
      }
      // The event sets a person property, so it processes the person, as on posthog-ios. With
      // personProfiles 'never' it is still captured, personless, as on posthog-android.
      if (this._personProfiles !== 'never') {
        this._requirePersonProcessing(
          `posthog.${event === '$feature_view' ? 'captureFeatureView' : 'captureFeatureInteraction'}`
        )
      }
      this.capture(event, {
        feature_flag: flag,
        ...(typeof variant === 'string' ? { feature_flag_variant: variant } : {}),
        $set: { [`${event}/${flag}`]: variant },
      })
    })
  }

  /**
   * Reloads feature flags from the server.
   *
   * PostHog loads feature flags when instantiated and refreshes whenever methods are called that affect the flag.
   * If you want to manually trigger a refresh, you can call this method.
   *
   * {@label Feature flags}
   *
   * @remarks
   * When the `disableRemoteFeatureFlags` option is set, this method is a no-op; supply
   * flag values via `updateFlags()` instead.
   *
   * @example
   * ```js
   * // reload feature flags
   * posthog.reloadFeatureFlags()
   * ```
   *
   * @public
   */
  reloadFeatureFlags(): void {
    super.reloadFeatureFlags()
  }

  /**
   * Reloads feature flags from the server asynchronously.
   *
   * PostHog loads feature flags when instantiated and refreshes whenever methods are called that affect the flag.
   * If you want to manually trigger a refresh and get the result, you can call this method.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * const { flags, variants, errorsLoading } = await posthog.reloadFeatureFlagsAsync()
   * ```
   *
   * @public
   *
   * @remarks
   * When the `disableRemoteFeatureFlags` option is set, no request is made and the
   * promise resolves with the currently stored flags (from `bootstrap` or `updateFlags()`).
   *
   * @returns Promise that resolves with the enabled flags, their values, and whether the reload failed, as
   * `onFeatureFlags` callbacks receive them. After a failed reload the values are the last known ones.
   */
  async reloadFeatureFlagsAsync(): Promise<PostHogFeatureFlagsLoaded> {
    try {
      await this.loadFeatureFlagsAsync()
    } catch (error) {
      this._logger.error('Error reloading feature flags', error)
      return { ...this._currentFeatureFlagsLoaded(), errorsLoading: true }
    }
    return this._currentFeatureFlagsLoaded()
  }

  /** @internal The loaded flags, including disabled ones. Use `getAllFeatureFlags()` instead. */
  getFeatureFlagDetails(): PostHogFeatureFlagDetails | undefined {
    return super.getFeatureFlagDetails()
  }

  // A payload that isn't valid JSON reads as null rather than as its raw string.
  protected decodeFeatureFlagPayload(payload: any): JsonType {
    if (typeof payload !== 'string') {
      return payload
    }
    try {
      return JSON.parse(payload)
    } catch {
      // Payloads are decoded on every flag read, so each malformed one is reported once.
      if (!this._malformedFlagPayloads.has(payload)) {
        this._malformedFlagPayloads.add(payload)
        this._logger.warn('Feature flag payload is not valid JSON; reading it as null.')
      }
      return null
    }
  }

  /**
   * Calls `callback` whenever feature flags load, including when a load fails.
   *
   * The callback receives the enabled flags, their values, and whether the latest load failed. After a
   * failed load the values are the last known ones, which can be empty. If flags have already loaded
   * when you register, it's also called with the current values shortly afterwards.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * const unsubscribe = posthog.onFeatureFlags(({ flags, variants, errorsLoading }) => {
   *   if (errorsLoading) {
   *     // flags and variants hold the last known values
   *   }
   *   if (variants['new-checkout'] === 'test') {
   *     // show the test variant
   *   }
   * })
   * ```
   *
   * @public
   *
   * @param callback Called with the enabled flags, their values, and whether the latest load failed
   * @returns A function that stops further calls
   */
  onFeatureFlags(callback: (loaded: PostHogFeatureFlagsLoaded) => void): () => void {
    let active = true
    let delivered = false
    const deliver = (): void => {
      if (!active) {
        return
      }
      delivered = true
      // A throwing app callback must not stop the other listeners or the flag load itself.
      try {
        callback(this._currentFeatureFlagsLoaded())
      } catch (error) {
        this._logger.error('onFeatureFlags callback threw:', error)
      }
    }
    const unsubscribe = this.on('featureflags', deliver)
    if (this._featureFlagsLoaded) {
      void Promise.resolve().then(() => {
        // reset() in the same tick discards the loaded flags, so there's nothing to catch up on.
        if (this._featureFlagsLoaded && !delivered) {
          deliver()
        }
      })
    }
    return () => {
      active = false
      unsubscribe()
    }
  }

  private _currentFeatureFlagsLoaded(): PostHogFeatureFlagsLoaded {
    const variants: Record<string, string | boolean> = {}
    for (const [key, value] of Object.entries(this.getFeatureFlagDetails()?.featureFlags ?? {})) {
      if (isEnabledFlagValue(value)) {
        variants[key] = value
      }
    }
    return { flags: Object.keys(variants), variants, errorsLoading: this.didLatestFeatureFlagsLoadFail() }
  }

  /**
   * Replaces (or merges into) the stored feature flags and payloads with locally supplied
   * values, exactly as if they had been returned by the flags endpoint: the values are
   * persisted, `getFeatureFlag()`/`getFeatureFlagResult()` read them back, and
   * `onFeatureFlags` listeners fire. Makes no network request.
   *
   * Intended for apps that evaluate flags outside the SDK (e.g. server-side local
   * evaluation) and push the results in at runtime, typically together with the
   * `disableRemoteFeatureFlags` option so the SDK never fetches flags itself.
   *
   * {@label Feature flags}
   *
   * @remarks
   * The values are cleared by `reset()`, so push them again after an identity change.
   *
   * @example
   * ```js
   * // replace all stored flags with locally evaluated ones
   * posthog.updateFlags({ 'my-flag': true, 'multivariate-flag': 'variant-1' })
   * ```
   *
   * @example
   * ```js
   * // include payloads
   * posthog.updateFlags({ 'my-flag': true }, { 'my-flag': { color: 'blue' } })
   * ```
   *
   * @example
   * ```js
   * // merge into the stored flags instead of replacing them
   * posthog.updateFlags({ 'my-flag': false }, undefined, { merge: true })
   * ```
   *
   * @public
   *
   * @param flags - Flag keys mapped to their values (boolean, or a variant string)
   * @param payloads - Optional flag keys mapped to their JSON payloads
   * @param options - Set `merge: true` to merge with the currently stored flags instead of replacing them
   */
  updateFlags(
    flags: Record<string, boolean | string>,
    payloads?: Record<string, JsonType>,
    options?: { merge?: boolean }
  ): void {
    super.updateFlags(flags, payloads, options)
  }

  /**
   * Associates the current user with a group.
   *
   * Group analytics allows you to associate the events for that person's session with a group (e.g. teams, organizations, etc.).
   * This is a paid feature and is not available on the open-source or free cloud plan.
   *
   * {@label Group analytics}
   *
   * @example
   * ```js
   * // associate with a group
   * posthog.group('company', 'company_id_in_your_db')
   * ```
   *
   * @example
   * ```js
   * // associate with a group and update properties
   * posthog.group('company', 'company_id_in_your_db', {
   *   name: 'Awesome Inc.',
   *   employees: 11,
   * })
   * ```
   *
   * @public
   *
   * @param groupType The type of group (e.g. 'company', 'team')
   * @param groupKey The unique identifier for the group
   * @param properties Optional properties to set for the group
   * @param options Optional capture options for the `$groupidentify` event
   */
  group(
    groupType: string,
    groupKey: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    super.group(groupType, groupKey, properties, options)

    // Automatically cache group properties for feature flag evaluation
    if (properties && Object.keys(properties).length > 0) {
      const propsToCache: Record<string, JsonType> = {}
      Object.keys(properties).forEach((key) => {
        const value = properties[key]
        if (value !== null && value !== undefined) {
          propsToCache[key] = value
        }
      })
      if (Object.keys(propsToCache).length > 0) {
        this.setGroupPropertiesForFlags({
          [groupType]: propsToCache,
        })
      }
    }
  }

  /**
   * Sends a `$groupidentify` event that sets properties on a group, without associating the
   * current user's events with it. Use `group()` to do both.
   *
   * @public
   *
   * @param groupType The type of group (e.g. 'company', 'team')
   * @param groupKey The unique identifier for the group
   * @param groupProperties Optional properties to set for the group
   * @param options Optional capture options for the `$groupidentify` event
   */
  groupIdentify(
    groupType: string,
    groupKey: string | number,
    groupProperties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    super.groupIdentify(groupType, groupKey, groupProperties, options)
  }

  /**
   * Assigns an alias to the current user.
   *
   * Sometimes, you want to assign multiple distinct IDs to a single user. This is helpful when your primary distinct ID is inaccessible.
   * For example, if a distinct ID used on the frontend is not available in your backend.
   *
   * {@label Identification}
   *
   * @example
   * ```js
   * // set alias for current user
   * posthog.alias('distinct_id')
   * ```
   *
   * @public
   *
   * @param alias The alias to assign to the current user
   * @param options Optional capture options for the `$create_alias` event
   */
  alias(alias: string, options?: PostHogCaptureOptions): void {
    super.alias(alias, options)
  }

  /**
   * Gets the current user's distinct ID.
   *
   * You may find it helpful to get the current user's distinct ID. For example, to check whether you've already called identify for a user or not.
   * This returns either the ID automatically generated by PostHog or the ID that has been passed by a call to identify().
   *
   * {@label Identification}
   *
   * @example
   * ```js
   * // get current distinct ID
   * const distinctId = posthog.getDistinctId()
   * ```
   *
   * @public
   *
   * @returns The current user's distinct ID
   */
  getDistinctId(): string {
    return super.getDistinctId()
  }

  /**
   * Returns the stable device identifier used for device-level feature flag bucketing.
   * This ID persists across identify() and reset() calls, only changing on a fresh
   * app install, manual cache clearing, or OS-initiated storage cleanup.
   *
   * @returns The device ID, or an empty string if not yet initialized
   */
  getDeviceId(): string {
    const deviceId = this.getPersistedProperty<string>(PostHogPersistedProperty.DeviceId)
    if (!deviceId) {
      // Lazy init for upgrades: existing installs won't have a device_id yet
      const anonId = this.getAnonymousId()
      if (anonId) {
        this.setPersistedProperty(PostHogPersistedProperty.DeviceId, anonId)
        return anonId
      }
      return ''
    }
    return deviceId
  }

  /**
   * Sets person properties for feature flag evaluation.
   *
   * Sometimes, you might want to evaluate feature flags using properties that haven't been ingested yet, or were set incorrectly earlier.
   * You can do so by setting properties the flag depends on with this call. These are set for the entire session.
   * Successive calls are additive: all properties you set are combined together and sent for flag evaluation.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // set person properties for flags
   * posthog.setPersonPropertiesForFlags({'property1': 'value', property2: 'value2'})
   * ```
   *
   * @public
   *
   * @param properties The person properties to set for flag evaluation
   * @param reloadFeatureFlags Whether to reload feature flags after setting the properties. Defaults to true.
   */
  setPersonPropertiesForFlags(properties: Record<string, JsonType>, reloadFeatureFlags = true): void {
    super.setPersonPropertiesForFlags(properties, reloadFeatureFlags)
  }

  /**
   * Resets person properties for feature flag evaluation.
   *
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // reset person properties for flags
   * posthog.resetPersonPropertiesForFlags()
   * ```
   *
   * @public
   *
   * @param reloadFeatureFlags Whether to reload feature flags after setting the properties. Defaults to true.
   */
  resetPersonPropertiesForFlags(reloadFeatureFlags = true): void {
    super.resetPersonPropertiesForFlags()

    if (reloadFeatureFlags) {
      this.reloadFeatureFlags()
    }
  }

  /**
   * Sets group properties for feature flag evaluation.
   *
   * These properties are automatically attached to the current group (set via posthog.group()).
   * When you change the group, these properties are reset.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // set group properties for flags
   * posthog.setGroupPropertiesForFlags({'company': {'property1': 'value', property2: 'value2'}})
   * ```
   *
   * @public
   *
   * @param properties The group properties to set for flag evaluation
   * @param reloadFeatureFlags Whether to reload feature flags after setting the properties. Defaults to true.
   */
  setGroupPropertiesForFlags(properties: Record<string, Record<string, JsonType>>, reloadFeatureFlags = true): void {
    super.setGroupPropertiesForFlags(properties)

    if (reloadFeatureFlags) {
      this.reloadFeatureFlags()
    }
  }

  /**
   * Resets group properties for feature flag evaluation.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // reset group properties for flags
   * posthog.resetGroupPropertiesForFlags()
   * ```
   *
   * @public
   *
   * @param reloadFeatureFlags Whether to reload feature flags after setting the properties. Defaults to true.
   */
  resetGroupPropertiesForFlags(reloadFeatureFlags?: boolean): void
  /**
   * Resets the group properties of one group type for feature flag evaluation, keeping other group types.
   *
   * {@label Feature flags}
   *
   * @example
   * ```js
   * // reset the company group's properties for flags
   * posthog.resetGroupPropertiesForFlags('company')
   * ```
   *
   * @public
   *
   * @param groupType The group type whose properties to reset
   * @param reloadFeatureFlags Whether to reload feature flags after resetting the properties. Defaults to true.
   */
  resetGroupPropertiesForFlags(groupType: string, reloadFeatureFlags?: boolean): void
  resetGroupPropertiesForFlags(groupTypeOrReloadFeatureFlags?: string | boolean, reloadFeatureFlags = true): void {
    if (typeof groupTypeOrReloadFeatureFlags === 'string') {
      const groupType = groupTypeOrReloadFeatureFlags
      this.wrap(() => {
        const properties = {
          ...this.getPersistedProperty<Record<string, Record<string, JsonType>>>(
            PostHogPersistedProperty.GroupProperties
          ),
        }
        delete properties[groupType]
        this.setPersistedProperty(PostHogPersistedProperty.GroupProperties, properties)
      })
    } else {
      super.resetGroupPropertiesForFlags()
      reloadFeatureFlags = groupTypeOrReloadFeatureFlags ?? true
    }

    if (reloadFeatureFlags) {
      this.reloadFeatureFlags()
    }
  }

  /**
   * Captures an event.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * posthog.capture('signed_up', { plan: 'pro' })
   * ```
   *
   * @example
   * ```js
   * // Tell PostHog not to create or update a person profile for this event
   * posthog.capture('signed_up', { plan: 'pro' }, { options: { process_person_profile: false } })
   * ```
   *
   * @public
   *
   * @param event - The name of the event
   * @param properties - Optional properties to include with the event
   * @param options - Optional capture options
   */
  capture(event: string, properties?: PostHogEventProperties, options?: PostHogCaptureOptions): void {
    super.capture(event, properties, options)
  }

  /**
   * Captures a screen view event.
   *
   * @remarks
   * This function requires a name. You may also pass in an optional properties object.
   * Once initialized, the screen name is registered immediately for subsequent events, including exceptions.
   * During initialization, screen registration and event capture retain their call order.
   * Exceptions use the last recorded screen, not a destination that has not yet been tracked.
   *
   * {@label Capture}
   *
   * @example
   * ```js
   * // Basic screen capture
   * posthog.screen('dashboard')
   * ```
   *
   * @example
   * ```js
   * // Screen capture with properties
   * posthog.screen('dashboard', {
   *     background: 'blue',
   *     hero: 'superhog',
   * })
   * ```
   *
   * @public
   *
   * @param name - The name of the screen
   * @param properties - Optional properties to include with the screen event
   * @param options - Optional capture options
   */
  async screen(name: string, properties?: PostHogEventProperties, options?: PostHogCaptureOptions): Promise<void> {
    // Keep queued captures in order during initialization, without yielding once the client is ready.
    if (!this._isInitialized) {
      await this._initPromise
    }
    this.registerForSession({
      $screen_name: name,
    })

    return this.capture(
      '$screen',
      {
        ...properties,
        $screen_name: name,
      },
      options
    )
  }

  // With replay off, a load still evaluates for a pending start, for a recording the app started that
  // the project has since turned off, and for one the app started (or is still starting) under trigger
  // groups, whose minimum duration follows the groups. The cached config counts too: a recording
  // started under v1 has no armed groups when a v2 config arrives.
  private _shouldEvaluateSessionReplay(): boolean {
    return (
      this._isEnableSessionReplay() ||
      !!this._manualRecordingStartRequest?.pending ||
      this._isProjectDisabledAppRecording(
        this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig)
      ) ||
      ((this._sessionReplayStartedByApp || this._manualRecordingStartRequest !== undefined) &&
        (this._sessionReplayTriggerGroups !== null ||
          parseSessionRecordingTriggerGroups(this.getPersistedProperty(PostHogPersistedProperty.SessionReplay)) !==
            null))
    )
  }

  _isEnableSessionReplay(): boolean {
    // Session replay has no macOS backend, so it is never enabled there (crash tracking still is).
    return !this.isDisabled && !isMacOS() && (this._enableSessionReplay ?? false)
  }

  // Replay is intentionally off: remotely (project setting or quota) or locally (opted out, or the
  // app does not want it). A start/stop made by the app flips `_sessionReplayWanted`; internal
  // stops (linked flag, sampling) leave it alone, so a recording that is merely held stays on.
  // A running recorder is never off, so `disabled` never contradicts native, which may still be
  // stopping after a remote off or an app stop.
  private _isSessionReplayOff(): boolean {
    if (this._isNativeRecorderRunning()) {
      return false
    }
    const remoteConfig = this.getPersistedProperty<{ sessionRecording?: unknown; quotaLimited?: unknown }>(
      PostHogPersistedProperty.RemoteConfig
    )
    const quotaLimited = remoteConfig?.quotaLimited
    if (
      remoteConfig?.sessionRecording === false ||
      (Array.isArray(quotaLimited) && quotaLimited.includes('mobile_recordings'))
    ) {
      return true
    }
    return this.optedOut || !this._sessionReplayWanted
  }

  private _isNativeRecorderRunning(): boolean {
    const status = this._nativeSessionReplayDebugProperties?.['$recording_status']
    return status === 'active' || status === 'buffering'
  }

  private _isNativeSessionOwner(): boolean {
    return nativeSessionOwner === undefined || nativeSessionOwner === this
  }

  private _isSameProjectAs(other: PostHog): boolean {
    return other.projectToken === this.projectToken && other.host === this.host
  }

  private _canTakeOverNativeSession(owner: PostHog): boolean {
    return !this._isNativePluginInitialized() && this._isSameProjectAs(owner)
  }

  _resetSessionId(
    reactNativeSessionReplay: { endSession(): unknown; startSession(sessionId: string): unknown } | undefined,
    sessionId: string
  ): void {
    // _resetSessionId is only called if reactNativeSessionReplay not undefined, but the linter wasn't happy
    if (reactNativeSessionReplay && this._isNativeSessionOwner()) {
      reactNativeSessionReplay.endSession()
      onNativeSession()
      reactNativeSessionReplay.startSession(sessionId)
      onNativeSession(sessionId)
    }
  }

  getSessionId(): string {
    const sessionId = super.getSessionId()

    const nativeInUse = this._isEnableSessionReplay() || this._isNativePluginInitialized()
    // A manual start held by sampling with replay off still needs the rotation re-evaluation below.
    if (!nativeInUse && !this._manualRecordingStartRequest?.pending) {
      return sessionId
    }

    if (nativeInUse) {
      // only rotate if there is a new sessionId and it is different from the current one
      if (sessionId.length > 0 && this._currentSessionId && sessionId !== this._currentSessionId) {
        if (OptionalReactNativePlugin) {
          try {
            this._resetSessionId(OptionalReactNativePlugin, String(sessionId))
            this._refreshNativeSessionReplayDebugProperties()
            this._logger.info(`sessionId rotated from ${this._currentSessionId} to ${sessionId}.`)
          } catch (e) {
            this._logger.error(`Failed to rotate sessionId: ${e}.`)
          }
        }
        this._currentSessionId = sessionId
      } else {
        this._logger.info(
          `sessionId not rotated, sessionId ${sessionId} and currentSessionId ${this._currentSessionId}.`
        )
      }
    }

    // Triggers and trigger groups are decided per session: re-evaluate once the session moves on from
    // the one last evaluated, whether or not native has initialized (a sampled-out session never does).
    if (
      sessionId.length > 0 &&
      this._replayEvaluatedSessionId !== undefined &&
      sessionId !== this._replayEvaluatedSessionId &&
      (this._sessionReplayEventTriggers.length > 0 || this._sessionReplayTriggerGroups !== null)
    ) {
      this._replayEvaluatedSessionId = sessionId
      void this._evaluateAndStartSessionReplay()
    }

    return sessionId
  }

  resetSessionId(): void {
    super.resetSessionId()
    if (
      (this._isEnableSessionReplay() || this._isNativePluginInitialized()) &&
      OptionalReactNativePlugin &&
      this._isNativeSessionOwner()
    ) {
      try {
        OptionalReactNativePlugin.endSession()
        onNativeSession()
        this._refreshNativeSessionReplayDebugProperties()
        this._logger.info(`Native PostHog session ended.`)
      } catch (e) {
        this._logger.error(`Native PostHog session failed to end: ${e}.`)
      }
    }
  }

  /**
   * Starts session recording.
   * This method will have no effect if PostHog is not enabled, or if session replay is disabled in your project settings.
   *
   * A refused manual start is retried with successive delays of 1, 2, 4, 8, and 16 seconds,
   * and on subsequent feature flags loads while pending. This promise resolves after the
   * initial attempt, without waiting for retries or guaranteeing recording is active.
   * A newer start supersedes an unfinished request. Stop, opt-out, and shutdown cancel pending
   * starts, including one trigger groups hold. `reset()` cancels any other pending start, but keeps
   * one trigger groups hold, one still waiting for the first remote config, and a recording the app
   * started that the groups paused: each is re-gated for the new session. A start is only waiting
   * for the config once this call has run, so await it before a `reset()` in the same tick.
   * Use `isSessionReplayActive()` to check the current recording state.
   *
   * Note: This is only available on iOS and Android. On web/macOS, this is a no-op.
   *
   * Requires `@posthog/react-native-plugin`.
   *
   * {@label Session Replay}
   *
   * @example
   * ```js
   * // Resume the current session recording
   * await posthog.startSessionRecording()
   * ```
   *
   * @example
   * ```js
   * // Start a new session recording
   * await posthog.startSessionRecording(false)
   * ```
   *
   * @public
   *
   * @param resumeCurrent - Whether to resume recording of current session (true) or start a new session (false). Defaults to true.
   */
  async startSessionRecording(resumeCurrent: boolean = true): Promise<void> {
    this._cancelManualRecordingStart()
    const startOrder = nextReplayStart()
    // A call made while opted out does not change what opt-in restores. On macOS it's a no-op.
    if (!this.optedOut && !isMacOS()) {
      this._sessionReplayWanted = true
      this._appReplayStartOrder = startOrder
      onAppStart(this._replayNetworkClient, startOrder)
    }
    const request: ManualRecordingStartRequest = { startOrder, pending: false, retryCount: 0, resumeCurrent }
    this._manualRecordingStartRequest = request
    // Chained here, not in _startSessionRecording (which _evaluateAndStartSessionReplayInternal
    // also calls from inside this chain — re-chaining there deadlocks), so two callers can't
    // both enter initializeNativePlugin() and race their pluginConfigs.
    this._sessionReplayEvalChain = this._sessionReplayEvalChain
      .catch(() => {})
      .then(async () => {
        if (!(await this._attemptManualRecordingStart(request))) {
          void this._syncNativeReplayNetworkState()
        }
      })
    await this._sessionReplayEvalChain
  }

  private _cancelManualRecordingStart(): void {
    clearTimeout(this._manualRecordingStartRequest?.timer)
    this._manualRecordingStartRequest = undefined
  }

  // A manual start or stop moves the recorder too, so the automatic evaluation must see it: a stale
  // active flag skips its next start as "Already recording", a stale inactive one skips its next pause.
  private _markRecorderActive(active: boolean): void {
    this._sessionReplayRecordingActive = active
    this._sessionReplayStartFailed = false
  }

  private async _attemptManualRecordingStart(request: ManualRecordingStartRequest): Promise<boolean> {
    if (this._manualRecordingStartRequest !== request) {
      return false
    }
    if (this.isDisabled || this.optedOut) {
      this._cancelManualRecordingStart()
      return false
    }
    // Native doesn't match event triggers for React Native, so the restore waits here. A matching
    // event re-evaluates replay, which retries this pending request.
    if (
      request.awaitEventTrigger &&
      this._sessionReplayEventTriggers.length > 0 &&
      !this._isEventTriggerActivatedForSession(super.getSessionId())
    ) {
      request.pending = true
      request.awaitReplayConfig = false
      // posthog-ios optIn() restarts the recorder by itself.
      if (this._sessionReplayNativeInitialized) {
        await this._stopSessionRecording()
      }
      return false
    }
    await this._initPromise
    // Until the config says whether the project is v1 or v2, a start would record under gates a v2
    // config may override. Native refuses a start before its own config loads all the same.
    const wasAwaitingReplayConfig = request.awaitReplayConfig === true
    request.awaitReplayConfig = this._isReplayConfigUnknown()
    if (request.awaitReplayConfig) {
      request.pending = true
      this._scheduleReplayConfigLoadRetry(!wasAwaitingReplayConfig)
      return false
    }
    // The project switch wins over an explicit start, as in posthog-js. The request waits like one
    // for a first config, so the config that turns replay back on starts it.
    if (
      this._isReplayDisabledForProject(
        this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig)
      )
    ) {
      request.pending = true
      request.awaitReplayConfig = true
      request.heldByGroups = false
      return false
    }
    // An explicit start keeps the v2 trigger group gates. A pending group holds the request, and a
    // matching event or flags load retries it.
    const groupsDecision = await this._evaluateTriggerGroupsForManualStart(request)
    if (this._manualRecordingStartRequest !== request) {
      return false
    }
    if (groupsDecision && !groupsDecision.shouldRecord) {
      // Pending or sampled out, the request stays until the app stops it: a later flags or config load
      // re-evaluates it.
      request.pending = true
      request.heldByGroups = true
      // Native optIn() restarts the recorder by itself.
      const stopped = this._sessionReplayNativeInitialized ? await this._stopSessionRecording() : undefined
      if (stopped) {
        this._markRecorderActive(false)
      }
      // Lowering the minimum while recording would release the held buffer, so only after a stop that held.
      if (stopped !== false) {
        await this._syncNativeMinimumDuration(groupsDecision)
      }
      return false
    }
    if (groupsDecision) {
      await this._syncNativeMinimumDuration(groupsDecision)
      if (this._manualRecordingStartRequest !== request) {
        return false
      }
    }
    request.heldByGroups = false

    const sessionIdBeforeStart = this.getPersistedProperty(PostHogPersistedProperty.SessionId)
    const started = await this._startSessionRecording(request.resumeCurrent, request.startOrder)
    // A retry resumes the session this attempt rotated into. A start native refused before the
    // rotation still owes the app its new session.
    if (this.getPersistedProperty(PostHogPersistedProperty.SessionId) !== sessionIdBeforeStart) {
      request.resumeCurrent = true
    }
    // Cancellation is synchronous; a bridge call already in flight can still finish later.
    // Do not let its result revive the old request or leave its recorder running.
    if (this._manualRecordingStartRequest !== request) {
      if (started) {
        await this._stopSessionRecording()
      }
      return false
    }
    if (started) {
      this._sessionReplayStartedByApp = true
      this._cancelManualRecordingStart()
      if (this._isEnableSessionReplay()) {
        this._markRecorderActive(groupsDecision !== null || this._areV1ReplayGatesOpen())
      }
    } else {
      request.pending = true
      this._scheduleManualRecordingStartRetry(request)
    }
    return started
  }

  // null under v1. With replay off the evaluation leaves the groups disarmed, so this arms them from
  // the cached config, which also lets a matching event activate a group and retry the request.
  // A new-session start rotates first, so the groups decide for the session that records.
  private async _evaluateTriggerGroupsForManualStart(
    request: ManualRecordingStartRequest
  ): Promise<SessionReplayTriggerGroupsDecision | null> {
    await this._initPromise
    const triggerGroups = parseSessionRecordingTriggerGroups(
      this.getPersistedProperty(PostHogPersistedProperty.SessionReplay),
      this._logger
    )
    if (triggerGroups === null || this._manualRecordingStartRequest !== request) {
      return null
    }
    if (!request.resumeCurrent && OptionalReactNativePlugin) {
      this._rotateSessionForManualStart()
      request.resumeCurrent = true
    }
    // With replay off nothing else records the evaluated session, so a held request needs it to see a rotation.
    this._replayEvaluatedSessionId = super.getSessionId()
    return this._evaluateTriggerGroups(triggerGroups, true)
  }

  private _evaluateTriggerGroups(
    triggerGroups: SessionReplayTriggerGroup[],
    explicitStart: boolean
  ): SessionReplayTriggerGroupsDecision {
    const sessionId = super.getSessionId()
    this._sessionReplayTriggerGroups = triggerGroups
    this._triggerGroupsEvaluator.onConfig(triggerGroups)
    // A session kept across an app restart keeps the groups it already activated, like the v1 trigger.
    this._triggerGroupsEvaluator.restoreActivation(
      sessionId,
      this.getPersistedProperty<SessionReplayTriggerGroupsActivation>(
        PostHogPersistedProperty.SessionReplayTriggerGroupsActivation
      )
    )
    this._checkTriggerGroupsScreen(sessionId, explicitStart)
    const decision = this._triggerGroupsEvaluator.evaluate(sessionId, this.getKnownFeatureFlags())
    this._registerTriggerGroupsDebugProperties(sessionId, decision)
    return decision
  }

  private _isReplayDisabledForProject(remoteConfig: Omit<PostHogRemoteConfig, 'surveys'> | undefined): boolean {
    return (
      this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) == null &&
      remoteConfig?.sessionRecording === false
    )
  }

  private _isProjectDisabledAppRecording(remoteConfig: Omit<PostHogRemoteConfig, 'surveys'> | undefined): boolean {
    return (
      this._sessionReplayStartedByApp &&
      this._sessionReplayNativeInitialized &&
      this._isReplayDisabledForProject(remoteConfig)
    )
  }

  // The project switch also ends a recording the app started, as in posthog-js. A stop that held parks
  // the start like one made while replay is off for the project, so turning it back on resumes it. A
  // failed stop leaves the recording the app's, so the next config or flags load retries the stop.
  private async _stopProjectDisabledAppRecording(): Promise<boolean> {
    const stopped = await this._stopSessionRecording()
    // stopSessionRecording() and optOut() during the native stop both clear the app's start.
    if (stopped && this._sessionReplayStartedByApp) {
      this._sessionReplayStartedByApp = false
      this._manualRecordingStartRequest ??= {
        startOrder: this._appReplayStartOrder,
        pending: true,
        retryCount: 0,
        resumeCurrent: true,
        awaitReplayConfig: true,
      }
    }
    return stopped
  }

  // A v1 manual start these gates allow joins the automatic recording, so a later gate off pauses it;
  // one they block overrides them. Read now, not from the last evaluation: a start queued around a
  // flags load records under the flags it sees. Event triggers activate per session, so they are
  // checked for the session this start records.
  private _areV1ReplayGatesOpen(): boolean {
    const cachedSessionReplayConfig = (this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) ?? {}) as {
      [key: string]: JsonType
    }
    return (
      !this._isReplayDisabledForProject(
        this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig)
      ) &&
      this._isSessionReplayLinkedFlagActive(cachedSessionReplayConfig) &&
      this._areV1EventTriggersOpen(cachedSessionReplayConfig)
    )
  }

  // Reads the cached config, not _sessionReplayEventTriggers: a start queued before the first config
  // runs before the evaluation arms them.
  private _areV1EventTriggersOpen(cachedSessionReplayConfig: { [key: string]: JsonType }): boolean {
    return (
      this._parseEventTriggers(cachedSessionReplayConfig['eventTriggers']).length === 0 ||
      this._isEventTriggerActivatedForSession(super.getSessionId())
    )
  }

  private _isReplayConfigUnknown(
    remoteConfig: unknown = this.getPersistedProperty(PostHogPersistedProperty.RemoteConfig)
  ): boolean {
    return remoteConfig == null && this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) == null
  }

  private _scheduleManualRecordingStartRetry(request: ManualRecordingStartRequest): void {
    const delay = MANUAL_RECORDING_START_RETRY_DELAYS_MS[request.retryCount]
    if (
      request.timer !== undefined ||
      delay === undefined ||
      !this._sessionReplayNativeInitialized ||
      !OptionalReactNativePlugin
    ) {
      return
    }
    request.retryCount++
    request.timer = safeSetTimeout(() => {
      request.timer = undefined
      this._sessionReplayEvalChain = this._sessionReplayEvalChain
        .catch(() => {})
        .then(async () => {
          await this._attemptManualRecordingStart(request)
        })
    }, delay)
  }

  // Before native setup there is no native session to sync: setup reads the rotated id itself.
  private _rotateSessionForManualStart(): void {
    if (this._isNativePluginInitialized()) {
      this._rotateReplaySession()
    } else {
      super.resetSessionId()
      this._currentSessionId = super.getSessionId()
    }
    // An explicit start into a new session is its own decision: don't re-evaluate it as a rotation.
    this._replayEvaluatedSessionId = super.getSessionId()
  }

  private _rotateReplaySession(): void {
    if (!OptionalReactNativePlugin) {
      return
    }
    super.resetSessionId()
    const newSessionId = super.getSessionId()
    // sync native + rn sessionId
    this._resetSessionId(OptionalReactNativePlugin, String(newSessionId))
    this._currentSessionId = newSessionId
  }

  // Both native SDKs refuse to start the recorder while their own remote config is not
  // loaded (PostHog.kt, PostHogSDK.swift) and resolve the call all the same, so ask the
  // recorder instead of reporting a success the caller cannot check.
  private async _confirmNativeRecordingStarted(): Promise<boolean> {
    const started = await OptionalReactNativePlugin!.isEnabled().catch((e) => {
      // Unknown state, so report the start rather than a failure nothing can act on.
      this._logger.warn(`Failed to confirm the session recording started: ${e}`)
      return true
    })

    this._invalidateNativeSessionReplayDebugProperties({ $recording_status: started ? 'active' : 'disabled' })

    if (!started) {
      this._logger.warn(
        'The native SDK refused to start session recording, usually because its remote config is not loaded yet. ' +
          'PostHog retries on the next feature flags load.'
      )
    }
    return started
  }

  // Shared start path. Also called by the flags-driven evaluation, which runs inside
  // _sessionReplayEvalChain and so must not re-enter it.
  private async _startSessionRecording(
    resumeCurrent: boolean,
    startOrder: number,
    automatic = false
  ): Promise<boolean> {
    await this._initPromise

    if (this.isDisabled) {
      return false
    }

    if (!OptionalReactNativePlugin) {
      // No native plugin loaded (web, or plugin not installed) - nothing to do
      return false
    }

    try {
      // If only error tracking is active, add replay to the existing native instance
      // rather than re-initializing.
      if (!this._sessionReplayNativeInitialized) {
        this._logger.info('Native session replay SDK not initialized, initializing now...')
        const initialized = await this.initializeNativePlugin(
          this._sessionReplayOptions,
          undefined,
          true,
          false,
          startOrder
        )
        if (!initialized) {
          this._logger.error('Failed to initialize native session replay SDK.')
          return false
        }
      }

      // Handle session ID if not resuming
      if (!resumeCurrent) {
        this._rotateReplaySession()
        // An explicit start into a new session is its own decision: don't re-evaluate it as a rotation.
        this._replayEvaluatedSessionId = this._currentSessionId
      }

      // Another client may have taken native ownership while init awaited. Only an app's own start takes it.
      if (automatic && !this._isNativeSessionOwner()) {
        return false
      }

      onNativeStartRecording(this._replayNetworkClient, startOrder)
      await OptionalReactNativePlugin.startRecording(resumeCurrent)
      await this._syncNativeReplayNetworkState()

      if (!(await this._confirmNativeRecordingStarted())) {
        return false
      }

      this._logger.info(`Session recording ${resumeCurrent ? 'resumed' : 'started'}.`)
      return true
    } catch (e) {
      this._logger.error(`Failed to start session recording: ${e}`)
      return false
    }
  }

  /**
   * Stops the current session recording if one is in progress.
   *
   * Note: This is only available on iOS and Android. On web/macOS, this is a no-op.
   *
   * Requires `@posthog/react-native-plugin`.
   *
   * It also cancels a start that trigger groups hold.
   *
   * {@label Session Replay}
   *
   * @example
   * ```js
   * await posthog.stopSessionRecording()
   * ```
   * @public
   */
  async stopSessionRecording(): Promise<void> {
    this._cancelManualRecordingStart()
    this._cancelAutomaticStartRetry()
    this._sessionReplayStartedByApp = false
    // Update the synchronous JS network capture mirror before the async bridge call settles.
    const stop = this.isDisabled ? undefined : onAppStop(this._replayNetworkClient)
    // Holds over an opt-in still in flight. A stop made while opted out is ignored on opt-in.
    if (!this.optedOut) {
      this._sessionReplayWanted = false
    }
    // Let an in-flight native start settle before stopping its recorder.
    this._sessionReplayEvalChain = this._sessionReplayEvalChain
      .catch(() => {})
      .then(async () => {
        const endHold = (): void => {
          if (stop) {
            endStopHold(stop)
          }
        }
        // Native also ignores a stop until an opt-in reaches it, and the evaluation after that stops it again.
        const optIn = this._replayOptIn
        const stopped = await this._stopSessionRecording(true, optIn ? undefined : endHold)
        if (optIn) {
          void optIn.then(() => {
            endHold()
            return this._syncNativeReplayNetworkState()
          })
        } else if (!stopped) {
          endHold()
          const synced = await this._syncNativeReplayNetworkState()
          if (stop && !synced) {
            onStopFailed(stop)
          }
        }
        // With replay off the groups only followed the app's recording, which has ended.
        if (!this._isEnableSessionReplay()) {
          this._sessionReplayTriggerGroups = null
          // A failed stop may leave native recording: its debug keys stay, and lowering the minimum
          // would release its buffer.
          if (stopped || !this._sessionReplayNativeInitialized) {
            this._unregisterTriggerGroupsDebugProperties()
            await this._syncNativeMinimumDuration(null)
          }
        }
      })
    await this._sessionReplayEvalChain
  }

  // Shared stop path, also called by the flags-driven evaluation. A stop the app asked for
  // (stopSessionRecording(), opt-out) may stop a recording its project owns from any client,
  // but a client's own flags only stop its own recording.
  private async _stopSessionRecording(byApp: boolean = false, onNativeStopped?: () => void): Promise<boolean> {
    // A client that could not start still passes the app's stop on.
    await this._initPromise.catch(() => {})

    if (this.isDisabled) {
      return false
    }

    if (!OptionalReactNativePlugin) {
      // No native plugin loaded (web, or plugin not installed) - nothing to do
      return false
    }

    try {
      if (
        !this._isNativeSessionOwner() &&
        !(byApp && nativeSessionOwner && this._isSameProjectAs(nativeSessionOwner))
      ) {
        this._logger.info('Session recording belongs to another PostHog client.')
        return false
      }

      // No time limit: native can still run a stop that it has not answered.
      await OptionalReactNativePlugin.stopRecording()
      onNativeStopped?.()
      await this._syncNativeReplayNetworkState()
      this._invalidateNativeSessionReplayDebugProperties({ $recording_status: 'disabled' })
      this._logger.info('Session recording stopped.')
      return true
    } catch (e) {
      this._logger.error(`Failed to stop session recording: ${e}`)
      return false
    }
  }

  /**
   * Returns whether session replay is currently active.
   *
   * Note: This is only available on iOS and Android. On web/macOS, this always returns false.
   *
   * {@label Session Replay}
   *
   * @example
   * ```js
   * const isActive = await posthog.isSessionReplayActive()
   * ```
   *
   * @public
   *
   * @returns Whether session replay is currently active
   */
  async isSessionReplayActive(): Promise<boolean> {
    await this._initPromise

    if (this.isDisabled) {
      return false
    }

    if (!OptionalReactNativePlugin) {
      // No native plugin loaded (web, or plugin not installed) - not active
      return false
    }

    if (nativeSessionOwner && nativeSessionOwner !== this && !this._isSameProjectAs(nativeSessionOwner)) {
      return false
    }

    try {
      return await OptionalReactNativePlugin.isEnabled()
    } catch (e) {
      this._logger.error(`Failed to check session replay status: ${e}`)
      return false
    }
  }

  /**
   * Associates events with a specific user. Learn more about [identifying users](https://posthog.com/docs/product-analytics/identify)
   *
   * {@label Identification}
   *
   * @example
   * ```js
   * // Basic identify
   * posthog.identify('distinctID', {
   *   email: 'user@posthog.com',
   *   name: 'My Name'
   * })
   * ```
   *
   * @example
   * ```js
   * // Using $set and $set_once
   * posthog.identify('distinctID', {
   *   $set: {
   *     email: 'user@posthog.com',
   *     name: 'My Name'
   *   },
   *   $set_once: {
   *     date_of_first_log_in: '2024-03-01'
   *   }
   * })
   * ```
   *
   * @public
   *
   * @param distinctId - A unique identifier for your user. Typically either their email or database ID.
   * @param properties - Optional dictionary with key:value pairs to set the person properties
   * @param options - Optional capture options
   */
  identify(distinctId: string, properties?: PostHogEventProperties, options?: PostHogCaptureOptions): void {
    const previousDistinctId = this.getDistinctId()

    // Extract $set_once before super.identify() because core deletes it from the properties object
    const userProps = properties?.$set || properties
    const userPropsOnce = properties?.$set_once

    super.identify(distinctId, properties, options)
    if (this.isIgnoredIdentifyId(distinctId)) {
      return
    }

    // Automatically cache person properties for feature flag evaluation

    const propsToCache: Record<string, JsonType> = {}
    if (userProps && typeof userProps === 'object' && !Array.isArray(userProps)) {
      Object.entries(userProps).forEach(([key, value]) => {
        if (value !== null && value !== undefined) {
          propsToCache[key] = value
        }
      })
    }

    const propsOnceToCache: Record<string, JsonType> = {}
    if (userPropsOnce && typeof userPropsOnce === 'object' && !Array.isArray(userPropsOnce)) {
      Object.entries(userPropsOnce).forEach(([key, value]) => {
        if (value !== null && value !== undefined) {
          propsOnceToCache[key] = value
        }
      })
    }

    if (Object.keys(propsToCache).length > 0 || Object.keys(propsOnceToCache).length > 0) {
      // super.identify() already handles reloading flags in all cases:
      // - When distinctId changes: it calls reloadFeatureFlags() directly
      // - When distinctId is the same but properties change: it calls setPersonProperties() which reloads flags
      // So we only need to set the properties here without triggering another reload.
      this.setPersonPropertiesForFlags(
        {
          $set: propsToCache,
          ...(Object.keys(propsOnceToCache).length > 0 ? { $set_once: propsOnceToCache } : {}),
        },
        false
      )
    }

    if (OptionalReactNativePlugin) {
      // Queued, not inline: a same-tick reset() is already on _nativeChain and must land first,
      // or its post-reset anonymous id gets overwritten. No init check here — gating on
      // _isNativePluginInitialized() would lose every identify() issued while setup() is in
      // flight, which is most startup identifies.
      void this._enqueueNative('identify', (plugin) => {
        const nativeDistinctId = String(this.getDistinctId() || previousDistinctId)
        const anonymousId = String(this.getAnonymousId())
        const identified = plugin.identify(nativeDistinctId, anonymousId)
        this._logger.info(
          `Native PostHog identified with distinctId ${nativeDistinctId} and anonymousId ${anonymousId}.`
        )
        return identified
      })
    }

    // Account-switch safety — same as reset().
    void this._eventsStorage.waitForPersist()
  }

  /**
   * Capture a caught exception manually
   *
   * Exceptions also include capture-time `$app_state` (active, background, inactive or extension) on any
   * platform where React Native AppState provides a known value. On iOS and Android, optional
   * `expo-updates` (0.25.0 or newer) adds `$expo_update_id`, `$expo_runtime_version`, `$expo_channel`
   * and `$expo_is_embedded_launch` for enabled updates outside development mode. Unknown values
   * are omitted.
   * These exception-only fields are separate from the static app metadata controlled by
   * `customAppProperties`, including the existing `$app_version` and `$app_build`.
   * Override these fields with `additionalProperties`, or remove them using `before_send`.
   *
   * {@label Error tracking}
   *
   * @public
   *
   * @example
   * ```js
   * // Capture a caught exception
   * try {
   *   // something that might throw
   * } catch (error) {
   *   posthog.captureException(error)
   * }
   * ```
   *
   * @example
   * ```js
   * // With additional properties
   * posthog.captureException(error, {
   *   customProperty: 'value',
   *   anotherProperty: ['I', 'can be a list'],
   *   ...
   * })
   * ```
   *
   * @param {Error} error The error to capture
   * @param {Object} [additionalProperties] Any additional properties to add to the error event
   * @param hint Optional details about how the error was caught
   * @param options Optional capture options for the `$exception` event
   * @returns {void}
   */
  captureException(
    error: Error | unknown,
    additionalProperties: PostHogEventProperties = {},
    hint?: CoreErrorTracking.EventHint,
    options?: PostHogCaptureOptions
  ): void {
    try {
      const result = this.captureExceptionInternal(error, additionalProperties, hint, options)
      if (result?.additionalProperties?.$exception_level === 'fatal') {
        void this._eventsStorage.waitForPersist()
        void this._logsStorage.waitForPersist()
      }
    } catch (e) {
      this._logger.error('Error while capturing $exception:', e)
    }
  }

  private captureExceptionInternal(
    error: Error | unknown,
    additionalProperties: PostHogEventProperties = {},
    hint?: CoreErrorTracking.EventHint,
    options?: PostHogCaptureOptions
  ): {
    eventUuid: string
    timestamp: string
    additionalProperties: PostHogEventProperties
  } | null {
    const resolvedHint: CoreErrorTracking.EventHint = hint ?? {
      mechanism: { handled: true, type: 'generic' },
      syntheticException: new Error('Synthetic Error'),
    }

    const exceptionProperties = this.buildExceptionProperties(error, resolvedHint)
    if (this._errorTracking.shouldSuppressException(exceptionProperties.$exception_list)) {
      this._logger.info('Skipping exception capture because a suppression rule matched')
      return null
    }

    const merged: PostHogEventProperties = { ...getExceptionContext(), ...additionalProperties }

    // Attach the rolling exception-steps buffer (no-op if the caller already provided their own).
    const finalAdditional = this._errorTracking.attachExceptionSteps(merged)

    const captureOptions: PostHogCaptureOptions = {
      ...(options || {}),
      _originatedFromCaptureException: true,
    }

    this.capture('$exception', { ...exceptionProperties, ...finalAdditional }, captureOptions)

    const eventUuid = captureOptions.uuid ?? ''
    const timestamp = (captureOptions.timestamp ?? new Date()).toISOString()
    return {
      eventUuid,
      timestamp,
      additionalProperties: finalAdditional,
    }
  }

  private buildExceptionProperties(error: Error | unknown, hint: CoreErrorTracking.EventHint): PostHogEventProperties {
    try {
      const builder = this.getErrorPropertiesBuilder()
      const exceptionProperties = builder.buildFromUnknown(error, hint) as unknown as PostHogEventProperties
      return exceptionProperties
    } catch (e) {
      this._logger.error('Error while building exception properties:', e)
      return {}
    }
  }

  /**
   * Records a breadcrumb-style exception step. Steps accumulate in a rolling, byte-bounded buffer
   * and are attached to every captured `$exception` as `$exception_steps`, giving the error tracking
   * UI a timeline of recent activity before each error.
   *
   * The `$timestamp` is captured at call time. The reserved keys `$message` and `$timestamp` are
   * stripped from `properties` — the SDK sets the canonical values. This method never throws.
   *
   * @example
   * ```js
   * posthog.addExceptionStep('User tapped Checkout', { screen: 'cart' })
   * ```
   *
   * @param {string} message A non-empty description of the step
   * @param {Object} [properties] Optional additional context to attach to the step
   * @returns {void}
   */
  addExceptionStep(message: string, properties?: Properties): void {
    this._errorTracking.addExceptionStep(message, properties)
  }

  protected override createErrorPropertiesBuilder(): CoreErrorTracking.ErrorPropertiesBuilder {
    return new CoreErrorTracking.ErrorPropertiesBuilder(
      [
        new CoreErrorTracking.PromiseRejectionEventCoercer(),
        new CoreErrorTracking.ErrorCoercer(),
        new CoreErrorTracking.ErrorEventCoercer(),
        new CoreErrorTracking.ObjectCoercer(),
        new CoreErrorTracking.StringCoercer(),
        new CoreErrorTracking.PrimitiveCoercer(),
      ],
      CoreErrorTracking.createStackParser(
        isHermes() ? 'hermes' : 'web:javascript',
        CoreErrorTracking.chromeStackLineParser,
        CoreErrorTracking.geckoStackLineParser
      )
    )
  }

  initReactNativeNavigation(options: PostHogAutocaptureOptions): boolean {
    return withReactNativeNavigation(this, options)
  }

  /**
   * Creates a person profile for the current user, if they don't already have one.
   *
   * This is useful when using `personProfiles: 'identified_only'` mode and you want to
   * explicitly create a profile for an anonymous user before they identify.
   *
   * If `personProfiles` is 'identified_only' and no profile exists, this will create one.
   * If `personProfiles` is 'never', this will log an error and do nothing.
   * If `personProfiles` is 'always' or a profile already exists, this is a no-op.
   *
   * {@label Identification}
   *
   * @example
   * ```js
   * // Create a person profile for an anonymous user
   * posthog.createPersonProfile()
   * ```
   *
   * @public
   */
  createPersonProfile(): void {
    super.createPersonProfile()
  }

  /**
   * Sets properties on the person profile associated with the current `distinct_id`.
   * Learn more about [identifying users](https://posthog.com/docs/product-analytics/identify)
   *
   * {@label Identification}
   *
   * @remarks
   * Updates user properties that are stored with the person profile in PostHog.
   *
   * If `personProfiles` is `identified_only` (the default) and the user is still anonymous, this creates a
   * person profile and enables person processing for that user. This is stored and stays on until `reset()`,
   * so this call and every later event from that user are processed and billed as identified events, even
   * if they never call `identify`. This is intentional, so the properties are never lost.
   *
   * To keep anonymous users personless, wait until you know who the user is and pass the properties to
   * `identify(distinctId, { $set, $set_once })`, or call this method after `identify`.
   * To target feature flags without creating a profile, use `setPersonPropertiesForFlags`.
   *
   * If `personProfiles` is set to `never`, this call is ignored.
   *
   * @example
   * ```js
   * // set user properties
   * posthog.setPersonProperties({
   *     email: 'user@example.com',
   *     plan: 'premium'
   * })
   * ```
   *
   * @example
   * ```js
   * // set properties with $set_once
   * posthog.setPersonProperties(
   *     { name: 'Max Hedgehog' },  // $set properties
   *     { initial_url: '/blog' }   // $set_once properties
   * )
   * ```
   *
   * @example
   * ```js
   * // set properties without reloading feature flags
   * posthog.setPersonProperties({ plan: 'premium' }, undefined, false)
   * ```
   *
   * @public
   *
   * @param userPropertiesToSet - Optional: An object of properties to store about the user.
   *   These properties will overwrite any existing values for the same keys.
   * @param userPropertiesToSetOnce - Optional: An object of properties to store about the user.
   *   If a property is previously set, this does not override that value.
   * @param reloadFeatureFlags - Whether to reload feature flags after setting the properties. Defaults to true.
   * @param options - Optional capture options for the `$set` event
   */
  setPersonProperties(
    userPropertiesToSet?: { [key: string]: JsonType },
    userPropertiesToSetOnce?: { [key: string]: JsonType },
    reloadFeatureFlags = true,
    options?: PostHogCaptureOptions
  ): void {
    super.setPersonProperties(userPropertiesToSet, userPropertiesToSetOnce, reloadFeatureFlags, options)
  }

  /**
   * Removes properties from the person profile associated with the current `distinct_id`.
   * Learn more about [identifying users](https://posthog.com/docs/product-analytics/identify)
   *
   * {@label Identification}
   *
   * @remarks
   * Like {@link setPersonProperties}, under `personProfiles: 'identified_only'` this creates a person profile
   * for an anonymous user and keeps person processing on for their later events until `reset()`.
   * If `personProfiles` is set to `never`, this call is ignored.
   *
   * @public
   *
   * @param propertyNames - The name (or names) of the person properties to remove.
   * @param reloadFeatureFlags - Whether to reload feature flags after removing the properties. Defaults to true.
   * @param options - Optional capture options for the `$set` event
   */
  unsetPersonProperties(
    propertyNames: string | string[],
    reloadFeatureFlags = true,
    options?: PostHogCaptureOptions
  ): void {
    super.unsetPersonProperties(propertyNames, reloadFeatureFlags, options)
  }

  public async getSurveys(): Promise<SurveyResponse['surveys']> {
    if (this._disableSurveys === true) {
      this._logger.info('Loading surveys is disabled.')
      this._cacheSurveys(null, 'disabled in config')
      return []
    }

    const surveys = this.getPersistedProperty<SurveyResponse['surveys']>(PostHogPersistedProperty.Surveys)

    if (surveys && surveys.length > 0) {
      this._logger.info('Surveys fetched from storage: ', JSON.stringify(surveys))
      return surveys
    }

    this._logger.info('No surveys found in storage')
    return []
  }

  /**
   * Returns a promise that resolves when surveys are ready to be loaded.
   * If surveys are already loaded and ready to go, returns a resolved promise instead.
   * @internal
   */
  _onSurveysReady(): Promise<void> {
    if (this._surveysReady) {
      // If surveys are already ready, resolve immediately
      return Promise.resolve()
    }

    if (!this._surveysReadyPromise) {
      this._surveysReadyPromise = new Promise<void>((resolve) => {
        this._surveysReadyResolve = resolve
      })
    }

    return this._surveysReadyPromise
  }

  private _surveysReadyResolve: (() => void) | null = null

  /**
   * Helper function to cache surveys to storage with consistent logging
   */
  private _cacheSurveys(surveys: Survey[] | null, source: string): void {
    this.setPersistedProperty<SurveyResponse['surveys']>(PostHogPersistedProperty.Surveys, surveys)

    if (surveys && surveys.length > 0) {
      this._logger.info(`Surveys cached from ${source}:`, JSON.stringify(surveys))
    } else if (surveys === null) {
      this._logger.info(`Surveys cleared (${source})`)
    } else {
      this._logger.info(`No surveys to cache from ${source})`)
    }
  }

  /**
   * Internal method to notify that surveys are ready
   */
  private _notifySurveysReady(): void {
    this._surveysReady = true
    if (this._surveysReadyResolve) {
      this._surveysReadyResolve()
      this._surveysReadyResolve = null
      this._surveysReadyPromise = null
    }
  }

  /**
   * Handle surveys from remote config response
   */
  private _handleSurveysFromRemoteConfig(response: any): void {
    if (this._disableSurveys === true) {
      this._logger.info('Loading surveys skipped, disabled.')
      this._cacheSurveys(null, 'remote config (disabled)')
      return
    }

    const surveys = response.surveys

    // The cached config returned after a failed fetch has no surveys field, so keep the cached surveys.
    // After a successful fetch core has already written the survey cache.
    if (surveys === undefined) {
      this._logger.info('No surveys in remote config, keeping cached surveys.')
      return
    }

    // Keep an authoritative empty list distinct from an unavailable survey cache.
    if (Array.isArray(surveys)) {
      this._cacheSurveys(surveys as Survey[], 'remote config')
    } else {
      this._cacheSurveys(null, 'remote config')
    }
  }

  /**
   * Registers this device's push token so PostHog Workflows can target it.
   * Requires `@posthog/react-native-plugin`.
   *
   * Registration happens at startup on its own when
   * {@link PostHogOptions.capturePushNotificationSubscriptions} is on, so call this for
   * token refreshes, which that startup fetch cannot see — on Android only, since a
   * refresh listener yields an FCM token and iOS defaults to APNs. Safe to call before
   * the native SDK is ready; the call queues rather than being dropped.
   *
   * `appId` says which provider delivers: the Firebase `project_id` for an FCM token, the
   * APNs bundle id for an APNs token. Unset, iOS uses the bundle id and Android the
   * default `FirebaseApp`'s project id, so pass it if you don't use Firebase or use a
   * non-default project. Registration fails server-side if your PostHog project has no
   * matching integration for `appId`.
   *
   * To use FCM on iOS too, pass the Firebase `project_id` as `appId` and set
   * {@link PostHogOptions.capturePushNotificationSubscriptions} to `false` first —
   * otherwise the device registers twice (APNs under the bundle id, FCM under the project
   * id), a Workflow with both integrations delivers twice, and
   * {@link unregisterPushNotificationToken} clears only the most recent.
   *
   * Not supported on web or macOS.
   */
  async registerPushNotificationToken(deviceToken: string, options?: { appId?: string }): Promise<void> {
    return this._callPushPlugin(
      'registerPushNotificationToken',
      // requireInit: a host driving registration itself may have both capture flags off, so
      // nothing else would ever bring the native SDK up and the token would be dropped.
      { allowMacOS: false, requireInit: true, noop: 'token not registered' },
      (plugin) => {
        // Native persists the subscription across launches; remember that so a later
        // launch's cleanup knows to boot native (see unregister/reset).
        this.setPersistedProperty(PostHogPersistedProperty.PushRegistered, true)
        return plugin.registerPushNotificationToken(deviceToken, options?.appId ?? null)
      }
    )
  }

  /**
   * Unregisters this device's push token so Workflows stop targeting it — for example
   * from your logout flow. Requires `@posthog/react-native-plugin`.
   *
   * Durable: a failed or offline request retries on the next flush or launch. `reset()`
   * already moves a registered token to the new identity, so this is only needed if you
   * manage subscriptions yourself.
   *
   * Not supported on web or macOS.
   */
  async unregisterPushNotificationToken(): Promise<void> {
    return this._callPushPlugin(
      'unregisterPushNotificationToken',
      // requireInit only when a manual register persisted a subscription: native keeps it
      // across launches, so cleanup must boot native even in a process where nothing else
      // initialized it. Without one, native never came up with anything to remove, and
      // booting it to delete nothing would defeat the opt-out this usually follows.
      {
        allowMacOS: false,
        allowWhenOptedOut: true,
        requireInit: this.getPersistedProperty(PostHogPersistedProperty.PushRegistered) === true,
        noop: 'nothing to unregister',
      },
      (plugin) => {
        // Clear on dispatch: both native SDKs persist the delete intent before their
        // consent/network gates and retry it on later launches, so the retry is native's
        // from here on.
        this.setPersistedProperty(PostHogPersistedProperty.PushRegistered, null)
        return plugin.unregisterPushNotificationToken()
      }
    )
  }

  /**
   * Captures `$push_notification_opened` when a user opens a push notification.
   * Requires `@posthog/react-native-plugin`.
   *
   * Only for taps {@link PostHogOptions.capturePushNotificationOpened} cannot see itself,
   * such as local notifications. A notification PostHog sent is still
   * counted once when both paths report it (same `posthog.invocation_id` and action within
   * five minutes); one from another provider is counted twice.
   *
   * Keys of `payload`'s `posthog` entry become `$notification_<key>` properties. Leave
   * `action` unset for a plain tap; `subtitle` is iOS only. The native SDK builds and
   * sends the event, so JS `before_send` never sees it — redact anything sensitive first.
   *
   * Not supported on web.
   */
  async capturePushNotificationOpened(options: {
    title?: string
    subtitle?: string
    body?: string
    payload?: { [key: string]: JsonType }
    action?: string
  }): Promise<void> {
    const properties: { [key: string]: JsonType } = {}
    for (const key of ['title', 'subtitle', 'body', 'payload', 'action'] as const) {
      if (options[key] !== undefined) {
        properties[key] = options[key]
      }
    }
    return this._callPushPlugin(
      'capturePushNotificationOpened',
      { allowMacOS: true, requireInit: true, noop: 'event not captured' },
      (plugin) => plugin.capturePushNotificationOpened(properties)
    )
  }

  // Shared guard skeleton for the push methods: disabled → unsupported platform →
  // plugin missing or outdated → queued behind native init → swallow-and-warn on rejection.
  private async _callPushPlugin(
    method: 'registerPushNotificationToken' | 'unregisterPushNotificationToken' | 'capturePushNotificationOpened',
    behavior: { allowMacOS: boolean; allowWhenOptedOut?: boolean; requireInit: boolean; noop: string },
    invoke: (plugin: NonNullable<typeof OptionalReactNativePlugin>) => Promise<void> | undefined
  ): Promise<void> {
    if (this.isDisabled) {
      return
    }
    // Unregistering removes a subscription, so it stays available after opt-out; the two that
    // send data do not.
    if (this.optedOut && !behavior.allowWhenOptedOut) {
      this._logger.warn(`${method} skipped: the user is opted out; ${behavior.noop}.`)
      return
    }
    if (isWeb() || (!behavior.allowMacOS && isMacOS())) {
      this._logger.warn(`${method} is not supported on ${isWeb() ? 'web' : 'macOS'}; ${behavior.noop}.`)
      return
    }
    if (!OptionalReactNativePlugin?.[method]) {
      this._logger.warn(`${method} requires @posthog/react-native-plugin; install or update it.`)
      return
    }
    return this._enqueueNative(
      method,
      (plugin) => {
        // Re-check consent: it may have been withdrawn while this waited its turn.
        if (this.optedOut && !behavior.allowWhenOptedOut) {
          this._logger.warn(`${method} skipped: the user is opted out; ${behavior.noop}.`)
          return
        }
        return invoke(plugin)
      },
      behavior.requireInit
    )
  }

  /**
   * The one channel for JS->native commands (identity, consent, push):
   *
   * - ordered: commands reach native in call order, so a reset() can't be overtaken by an
   *   identify() issued after it.
   * - late-bound: `run` reads live state at dispatch, so the newest identity/consent wins.
   * - init-gated: nothing runs before native setup(). `requireInit` brings a native SDK that
   *   was never set up all the way up rather than dropping the command.
   *
   * Never rejects — failures are logged.
   */
  private _enqueueNative(
    label: string,
    run: (plugin: NonNullable<typeof OptionalReactNativePlugin>) => Promise<void> | void,
    requireInit: boolean = false,
    // Runs the command on native that isn't initialized from JS when this answers true at dispatch.
    runUninitialized?: () => boolean
  ): Promise<void> {
    const next = this._nativeChain
      .catch(() => {})
      .then(async () => {
        if (this.isDisabled || isWeb() || !OptionalReactNativePlugin) {
          return
        }
        // ready() doesn't cover native setup — it's kicked off fire-and-forget, and the native
        // SDK resolves a call it dropped for not being initialized, so the caller sees a
        // success that registered nothing. _initPromise first: it is what assigns the eval
        // chain, so until it settles the chain is still its initial resolved value.
        await this._initPromise.catch(() => {})
        // Assigned by init, so read only after _initPromise. Adopting native set up before JS
        // initializes it, so a command issued meanwhile must wait for it rather than be skipped.
        await raceWithTimeout(
          this._earlyNativeDetect.catch(() => {}),
          NATIVE_CALL_TIMEOUT_MS
        )
        await this._sessionReplayEvalChain.catch(() => {})
        if (!this._isNativePluginInitialized() && !runUninitialized?.()) {
          if (!requireInit) {
            return
          }
          await this._ensureNativeInitialized()
          if (!this._isNativePluginInitialized()) {
            this._logger.warn(`${label} skipped: the native plugin is not initialized.`)
            return
          }
        }
        // A call that never settles (bridge torn down mid-call, or a native hang) would own
        // _nativeChain for the rest of the process, silently blocking every later
        // identify/reset/consent/push. Timing out doesn't cancel the native work, just stops
        // it blocking the queue.
        await raceWithTimeout(Promise.resolve(run(OptionalReactNativePlugin)), NATIVE_CALL_TIMEOUT_MS, () =>
          this._logger.warn(`Native PostHog ${label} timed out after ${NATIVE_CALL_TIMEOUT_MS}ms; continuing.`)
        )
      })
      .catch((e) => this._logger.warn(`Native PostHog ${label} failed: ${e}.`))
    this._nativeChain = next
    return next
  }

  // Brings native up on demand (push call, or late consent). Runs on the replay eval chain
  // to avoid racing a flags-driven evaluation. Callers re-check _isNativePluginInitialized
  // since the return value is also true on the nothing-to-do path.
  private _ensureNativeInitialized(): Promise<void> {
    this._sessionReplayEvalChain = this._sessionReplayEvalChain
      .catch(() => {})
      .then(async () => {
        if (!this._isNativePluginInitialized()) {
          // enableSessionReplay: false — only replay's own evaluation may start it; this just
          // brings the instance up. forcePush: true — needed even with both auto-capture flags
          // off, the one config nothing else would create an instance for.
          await this.initializeNativePlugin(this._sessionReplayOptions, undefined, false, true)
        }
      })
    return this._sessionReplayEvalChain
  }

  // Two native opt-ins: nativeCrashes covers the platform's own crash handler, while Android
  // NDK crashes are a separate posthog-android toggle (its tombstone scanner).
  private _nativeErrorAutocapture(options?: PostHogOptions): { nativeCrashes: boolean; androidNdkCrashes: boolean } {
    const autocapture = options?.errorTracking?.autocapture
    if (this.isDisabled || typeof autocapture !== 'object') {
      return { nativeCrashes: false, androidNdkCrashes: false }
    }
    // Android-only, so it must not bring up the native SDK on other platforms.
    const androidNdkCrashes = Platform.OS === 'android' && autocapture.androidNdkCrashes === true
    return { nativeCrashes: autocapture.nativeCrashes === true, androidNdkCrashes }
  }

  private _isAutocaptureNativeErrors(options?: PostHogOptions): boolean {
    const { nativeCrashes, androidNdkCrashes } = this._nativeErrorAutocapture(options)
    return nativeCrashes || androidNdkCrashes
  }

  /**
   * Fatal JavaScript exceptions are handed to the native SDK, which persists them to its own
   * disk queue synchronously before the process dies. That only works if the native SDK is
   * set up, so JS uncaught-exception autocapture now warrants native init on its own — an app
   * that enabled neither replay, native crashes nor push would otherwise have no durable
   * fatal path at all.
   */
  private _isFatalJsCaptureNativeEnabled(): boolean {
    if (this.isDisabled || this.optedOut || isWeb() || this._persistence === 'memory') {
      return false
    }
    return this._errorTracking.isUncaughtExceptionAutocaptureEnabled()
  }

  private _isNativePluginInitialized(): boolean {
    return (
      this._sessionReplayNativeInitialized ||
      this._nativeErrorTrackingInitialized ||
      this._pushNativeInitialized ||
      this._earlyNativeAdoptedInitialized ||
      this._fatalJsCaptureNativeInitialized
    )
  }

  // Push is enabled unless everything push-related is switched off: both auto-capture
  // flags default to true, matching the native SDKs.
  //
  // `force` covers a host that disabled both auto-capture flags to drive registration itself —
  // the native SDK still must exist. It bypasses only the auto-capture test; consent/platform/
  // plugin-support still gate, and the config built from `options` means forcing never
  // re-enables auto-capture.
  private _isPushNativeEnabled(options?: PostHogOptions, force: boolean = false): boolean {
    // optedOut is the persisted consent state; isDisabled is the static `disabled` option.
    // Push registers a durable device token, so it must respect consent, not just `disabled`.
    if (this.isDisabled || this.optedOut || isWeb() || this._pushNativeUnsupported) {
      return false
    }
    return (
      force ||
      options?.capturePushNotificationSubscriptions !== false ||
      options?.capturePushNotificationOpened !== false ||
      !!options?.pushIdentityProvider
    )
  }

  private _warnReplayNetworkBridgeUnsupported(hasMaskCallback: boolean): void {
    if (this._replayNetworkBridgeUnsupportedWarned) {
      return
    }
    this._replayNetworkBridgeUnsupportedWarned = true
    try {
      console.warn(
        hasMaskCallback
          ? '[PostHog] Session replay network capture options (captureNetworkHeaders, captureNetworkBodies, maskCapturedNetworkRequest) require a newer @posthog/react-native-plugin native build. ' +
              'Native network recording is turned off once this client sets native up, so that maskCapturedNetworkRequest is not bypassed; upgrade @posthog/react-native-plugin and rebuild your app.'
          : '[PostHog] Session replay network capture options (captureNetworkHeaders, captureNetworkBodies) require a newer @posthog/react-native-plugin native build. ' +
              'Headers and bodies will not be captured; upgrade @posthog/react-native-plugin and rebuild your app.'
      )
    } catch {
      // A throwing console must not stop setup from finishing.
    }
  }

  // Only an explicit false warns: Android, a project mismatch and older plugin builds leave it out.
  private _warnIfReplayNetworkCaptureNotApplied(setupResult: unknown): void {
    if (
      this._replayNetworkNotAppliedWarned ||
      (setupResult as { networkCaptureApplied?: unknown } | null | undefined)?.networkCaptureApplied !== false ||
      !hasJsNetworkCaptureOptions(this._sessionReplayOptions?.sessionReplayConfig)
    ) {
      return
    }
    this._replayNetworkNotAppliedWarned = true
    try {
      console.warn(
        "[PostHog] Session replay network capture options (captureNetworkHeaders, captureNetworkBodies, maskCapturedNetworkRequest) don't apply, because app code set up PostHogSDK.shared on iOS. " +
          "Headers and bodies aren't captured, and maskCapturedNetworkRequest doesn't see the requests that native network recording captures. " +
          "To turn native network recording off, set sessionReplayConfig.captureNetworkTelemetry = false in the app's PostHogConfig."
      )
    } catch {
      // A throwing console must not stop setup from finishing.
    }
  }

  private _getSessionReplaySnapshotEndpoint(): string {
    const cached = this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(
      PostHogPersistedProperty.RemoteConfig
    )
    const sr = cached?.sessionRecording
    if (sr && typeof sr === 'object' && !Array.isArray(sr) && typeof sr['endpoint'] === 'string' && sr['endpoint']) {
      return sr['endpoint']
    }
    const replay = this.getPersistedProperty<Record<string, JsonType>>(PostHogPersistedProperty.SessionReplay)
    if (replay && typeof replay['endpoint'] === 'string' && replay['endpoint']) {
      return replay['endpoint']
    }
    return '/s/'
  }

  private get _replayNetworkCapture(): PostHogReplayNetworkCapture | undefined {
    return getReplayNetworkCapture(this._replayNetworkClient)
  }

  private _joinReplayNetworkCapture(): void {
    if (isWeb() || isMacOS() || this._isShutDown || !OptionalReactNativePlugin) {
      return
    }
    joinReplayNetworkCapture(this._replayNetworkClient, nativeSessionOwner?._replayNetworkClient)
    const replayConfig = this._sessionReplayOptions?.sessionReplayConfig
    if (hasJsNetworkCaptureOptions(replayConfig) && !hasNetworkCaptureBridge()) {
      this._warnReplayNetworkBridgeUnsupported(typeof replayConfig?.maskCapturedNetworkRequest === 'function')
    }
  }

  private _syncNativeReplayNetworkState(): Promise<boolean> {
    return syncReplayNetworkState(this._replayNetworkClient)
  }

  // Takes the capture the command started with, because this client can shut down before the command settles, and the
  // hold it left would then keep the other clients from recording. Native can also have skipped the command.
  private async _settleReplayNetworkLifecycle(
    networkCapture: PostHogReplayNetworkCapture | undefined,
    lifecycleToken: number | undefined
  ): Promise<void> {
    if (lifecycleToken !== undefined) {
      networkCapture?.clearPendingLocalLifecycle(lifecycleToken)
    }
    await this._syncNativeReplayNetworkState()
  }

  /**
   * Initializes the native session replay SDK if not already initialized.
   * This is called automatically by startSessionReplay() or lazily by startSessionRecording().
   *
   * @returns true if the native SDK is ready (initialized or already was), false otherwise
   */
  private async initializeSessionReplayNative(
    options?: PostHogOptions,
    cachedRemoteConfig?: Omit<PostHogRemoteConfig, 'surveys'>
  ): Promise<boolean> {
    return this.initializeNativePlugin(options, cachedRemoteConfig, true)
  }

  private async initializeNativePlugin(
    options?: PostHogOptions,
    cachedRemoteConfig?: Omit<PostHogRemoteConfig, 'surveys'>,
    enableSessionReplay: boolean = this._isEnableSessionReplay(),
    forcePush: boolean = false,
    // Of the start that needs replay. Without one, setup() lifts no stop.
    startOrder: number = 0
  ): Promise<boolean> {
    const nativeErrorAutocapture = this._nativeErrorAutocapture(options)
    const enableNativeErrorTracking = nativeErrorAutocapture.nativeCrashes || nativeErrorAutocapture.androidNdkCrashes
    const enablePush = this._isPushNativeEnabled(options, forcePush)
    const enableFatalJsCapture = this._isFatalJsCaptureNativeEnabled()
    const enableAdopt = this._adoptsEarlyNative()

    // Session replay has no macOS backend — the native plugin no-ops its recording controls there.
    // Skip it in JS so we don't mark replay initialized or log a false "started" while nothing records.
    if (enableSessionReplay && isMacOS()) {
      if (!this._sessionReplayMacOSWarned) {
        this._sessionReplayMacOSWarned = true
        this._logger.warn('Session replay is not supported on macOS; ignoring.')
      }
      enableSessionReplay = false
    }

    if (!enableSessionReplay && !enableNativeErrorTracking && !enablePush && !enableFatalJsCapture && !enableAdopt) {
      return true
    }

    if (!OptionalReactNativePlugin) {
      // Only replay and error tracking warrant a warning: they are explicit opt-ins,
      // while push is on by default and shouldn't nag every plugin-less app.
      if (enableSessionReplay || enableNativeErrorTracking) {
        this._logger.warn(
          enableSessionReplay
            ? 'Session replay enabled but not installed.'
            : 'Native error tracking enabled but not installed.'
        )
      }
      // _logger only prints with debug, and 4.x apps with only posthog-react-native-session-replay
      // would otherwise lose replay on upgrade without a word.
      // A plugin older than 3.0 is installed but ignored, and OptionalPlugin already warned to upgrade it.
      if (enableSessionReplay && !isWeb() && !OptionalReactNativePluginRejected && !replayPluginMissingWarned) {
        replayPluginMissingWarned = true
        try {
          console.warn(
            '[PostHog] Session replay is enabled but @posthog/react-native-plugin is not installed, so nothing is recorded. ' +
              'posthog-react-native-session-replay is no longer used: install @posthog/react-native-plugin 3.0.0 or later and rebuild your app.'
          )
        } catch {
          // A throwing console must not stop the plugin-less setup from finishing.
        }
      }
      // Push is on by default, so latch it unsupported or every flags reload re-enters this
      // method just to return here.
      this._pushNativeUnsupported = true
      return false
    }

    if (
      (!enableSessionReplay || this._sessionReplayNativeInitialized) &&
      (!enableNativeErrorTracking || this._nativeErrorTrackingInitialized) &&
      (!enablePush || this._pushNativeInitialized) &&
      (!enableFatalJsCapture || this._fatalJsCaptureNativeInitialized) &&
      // Any earlier setup() from this client already adopted the running instance.
      (!enableAdopt || this._isNativePluginInitialized())
    ) {
      return true
    }

    // Both native SDKs ignore a second setup() once running (PostHogSDK.swift:139,
    // PostHog.kt:150), so whatever brought the instance up first — replay, error tracking, or
    // push — replay must resume on it instead of calling setup() again. Reaching here with
    // enableSessionReplay true already means sampling/event-trigger evaluation decided
    // recording may start.
    if (this._isNativePluginInitialized() && enableSessionReplay && !this._sessionReplayNativeInitialized) {
      this._sessionReplayNativeInitialized = true
      try {
        onNativeStartRecording(this._replayNetworkClient, startOrder)
        await OptionalReactNativePlugin.startRecording(true)
        await this._syncNativeReplayNetworkState()
      } catch (e) {
        // Left uninitialized, so the next evaluation tries the start again.
        this._sessionReplayNativeInitialized = false
        this._logger.warn(`Failed to start session recording on the running native SDK: ${e}`)
        return false
      }
      return this._confirmNativeRecordingStarted()
    }

    const sessionId = this.getSessionId()
    if (sessionId.length === 0) {
      this._logger.warn(`Native PostHog plugin enabled but no sessionId found.`)
      return false
    }

    const defaultThrottleDelayMs = 1000

    const {
      maskAllTextInputs = true,
      maskAllImages = true,
      maskAllSandboxedViews = true,
      captureTouches = true,
      captureLog: localCaptureLog = true,
      captureNetworkTelemetry: localCaptureNetworkTelemetry = true,
      verifyScreenshotMaskAlignment = false,
      screenshotScale,
      screenshotCompressionQuality,
      screenshotColorMode,
      iOSCaptureMethod: localIOSCaptureMethod,
      sampleRate: localSampleRate,
    } = options?.sessionReplayConfig ?? {}
    const iOSCaptureMethod = localIOSCaptureMethod === 'gpu' ? 'gpu' : 'standard'

    const throttleDelayMs = options?.sessionReplayConfig?.throttleDelayMs ?? defaultThrottleDelayMs

    // Gate captureLog and captureNetworkTelemetry using cached remote config.
    // The effective state is: localEnabled AND remoteEnabled.
    // If remote config hasn't loaded yet (no cached value), defaults to true (don't block locally enabled capture).
    const remoteConsoleLogEnabled = getRemoteConfigBool(
      cachedRemoteConfig?.sessionRecording,
      'consoleLogRecordingEnabled',
      true
    )
    const remoteNetworkTimingEnabled = getRemoteConfigBool(
      cachedRemoteConfig?.capturePerformance,
      'network_timing',
      true
    )
    // Under v2, per-group sampling replaces the remote rate; forwarding it would gate recording twice.
    const isTriggerGroupsConfig =
      parseSessionRecordingTriggerGroups(
        this.getPersistedProperty(PostHogPersistedProperty.SessionReplay),
        this._logger
      ) !== null
    const remoteSampleRateRaw = isTriggerGroupsConfig
      ? undefined
      : getRemoteConfigNumber(cachedRemoteConfig?.sessionRecording, 'sampleRate')

    const captureLog = localCaptureLog && remoteConsoleLogEnabled
    // Static local ownership (sdk-specs#338): when local headers, bodies, or maskCapturedNetworkRequest
    // is configured and the native plugin supports the JS network bridge, JS owns all network request
    // recording and native network recording is turned off once at setup(). If the native build lacks
    // the bridge, keep native timing unless maskCapturedNetworkRequest is configured (so native never
    // bypasses the masking callback).
    const replayConfig = options?.sessionReplayConfig ?? this._sessionReplayOptions?.sessionReplayConfig
    const hasJsNetworkCaptureConfig = hasJsNetworkCaptureOptions(replayConfig)
    const hasMaskNetworkRequestCallback = typeof replayConfig?.maskCapturedNetworkRequest === 'function'
    const jsOwnsNetworkCapture = hasJsNetworkCaptureConfig && hasNetworkCaptureBridge()
    if (hasJsNetworkCaptureConfig && !jsOwnsNetworkCapture) {
      this._warnReplayNetworkBridgeUnsupported(hasMaskNetworkRequestCallback)
    }
    // On Android the native SDK applies the remote value itself.
    const networkTimingAllowed = Platform.OS === 'android' || remoteNetworkTimingEnabled
    const suppressNativeNetworkTelemetry = jsOwnsNetworkCapture || hasMaskNetworkRequestCallback
    const networkCaptureOffLocally = suppressNativeNetworkTelemetry || !(localCaptureNetworkTelemetry ?? true)
    const captureNetworkTelemetry = !networkCaptureOffLocally && networkTimingAllowed

    const localSampleRateValid =
      localSampleRate === undefined ? undefined : isValidSampleRate(localSampleRate) ? localSampleRate : undefined
    const remoteSampleRateValid =
      remoteSampleRateRaw === undefined
        ? undefined
        : isValidSampleRate(remoteSampleRateRaw)
          ? remoteSampleRateRaw
          : undefined

    // Native samples on its own /config rate, which still carries the project's leftover v1 rate
    // under v2, unless a local rate overrides it. 1 keeps native from sampling at all.
    const sampleRate = isTriggerGroupsConfig
      ? (localSampleRateValid ?? 1)
      : (localSampleRateValid ?? remoteSampleRateValid)

    if (localCaptureLog && !remoteConsoleLogEnabled) {
      this._logger.info('captureLog disabled by remote config (consoleLogRecordingEnabled=false).')
    }
    if (!suppressNativeNetworkTelemetry && localCaptureNetworkTelemetry && !networkTimingAllowed) {
      this._logger.info('captureNetworkTelemetry disabled by remote config (capturePerformance.network_timing=false).')
    }
    if (localSampleRate !== undefined && localSampleRateValid === undefined) {
      this._logger.warn(
        `Ignoring invalid sessionReplayConfig.sampleRate '${localSampleRate}'. Expected a number between 0 and 1.`
      )
    }
    if (remoteSampleRateRaw !== undefined && remoteSampleRateValid === undefined) {
      this._logger.warn(
        `Ignoring invalid remote config sessionRecording.sampleRate '${remoteSampleRateRaw}'. Expected a number between 0 and 1.`
      )
    }
    if (localSampleRateValid !== undefined && remoteSampleRateValid !== undefined) {
      this._logger.warn(
        `Local sessionReplayConfig.sampleRate (${localSampleRateValid}) overrides the remote sampleRate ` +
          `(${remoteSampleRateValid}). The project setting is ignored while the local option is set. ` +
          `Remove sessionReplayConfig.sampleRate to follow the project setting.`
      )
    } else if (typeof sampleRate === 'number') {
      const source =
        localSampleRateValid !== undefined
          ? 'local config'
          : isTriggerGroupsConfig
            ? 'trigger groups default'
            : 'remote config'
      this._logger.info(`sampleRate set from ${source} (${sampleRate}).`)
    } else if (cachedRemoteConfig === undefined) {
      this._logger.warn(
        'Session replay starts with no sampleRate because no remote config is cached yet. ' +
          'Any project sample rate applies from the next launch.'
      )
    }

    const sdkReplayConfig = {
      maskAllTextInputs,
      maskAllImages,
      maskAllSandboxedViews,
      captureTouches,
      captureLog,
      captureNetworkTelemetry,
      networkCaptureOffLocally,
      verifyScreenshotMaskAlignment,
      ...(Number.isFinite(screenshotScale) ? { screenshotScale } : {}),
      ...(Number.isFinite(screenshotCompressionQuality) ? { screenshotCompressionQuality } : {}),
      ...(screenshotColorMode !== undefined ? { screenshotColorMode } : {}),
      iOSCaptureMethod,
      sampleRate,
      throttleDelayMs,
    }

    this._logger.info(
      `Native PostHog plugin (version ${OptionalReactNativePluginVersion ?? 'unknown'}) replay config: ${JSON.stringify(
        sdkReplayConfig
      )}`
    )

    // if Flags API has not returned yet, we will start session replay with default config.
    const sessionReplay = this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) ?? {}
    const cachedSessionReplayConfig = (sessionReplay as { [key: string]: JsonType }) ?? {}

    this._logger.info(
      `Session replay session recording from flags cached config: ${JSON.stringify(cachedSessionReplayConfig)}`
    )

    // Neither push nor fatal-JS capture needs native's own feature-flag preload — JS already
    // owns flags, and the fatal path only uses native as a durable queue. Native error
    // tracking's autocapture kill-switch does need it, as does replay, so only skip when
    // those two are not why we are here. Remote config isn't skippable: both native SDKs
    // deprecated that option to a no-op. Replay the app enabled counts even when this setup leaves it
    // off (a first launch still waiting on the config): native's linked flag needs those flags.
    const pushOnlyInit =
      (enablePush || enableFatalJsCapture || enableAdopt) &&
      !enableSessionReplay &&
      !this._isEnableSessionReplay() &&
      !enableNativeErrorTracking

    const sdkOptions = {
      projectToken: this.projectToken,
      host: this.host,
      debug: this.isDebug,
      distinctId: this.getDistinctId(),
      anonymousId: this.getAnonymousId(),
      sdkVersion: this.getLibraryVersion(),
      flushAt: this.flushAt,
      // Consent is persisted JS-side; without this the native SDK defaults to opted-in and
      // would keep registering a device token after optOut().
      optOut: this.optedOut,
      // Native stores consent for early setup on the next launch. A memory-only opt-in must not
      // outlive the session when the next launch's client starts opted out.
      persistOptIn: !(this._persistence === 'memory' && this._defaultOptIn === false),
      preloadFeatureFlags: !pushOnlyInit,
      // Native-sent requests (session replay, crash uploads) bypass the JS request path,
      // so the configured headers are passed through to the native plugin as well.
      requestHeaders: this._requestHeaders,
      // Applied before native setup, so the push open setup captures on a cold launch carries it.
      // null clears a value an earlier client left on the process-wide native SDK.
      appLanguage: this._appLanguage ?? null,
    }

    // Log header names only: requestHeaders values can carry secrets (e.g. an Authorization token).
    const loggableSdkOptions = { ...sdkOptions, requestHeaders: Object.keys(this._requestHeaders) }
    this._logger.info(`Native PostHog plugin sdk options: ${JSON.stringify(loggableSdkOptions)}`)

    try {
      const wasSessionReplayEnabled = enableSessionReplay
        ? await OptionalReactNativePlugin.isEnabled().catch(() => false)
        : false

      if (this._isShutDown) {
        return false
      }

      // setup() overwrites the native session id even when the native SDK ignores
      // it as a repeat setup, so only the owner of the native session may call it.
      if (nativeSessionOwner && nativeSessionOwner !== this && !this._canTakeOverNativeSession(nativeSessionOwner)) {
        this._logger.info('Native PostHog plugin already set up by another PostHog client.')
        return false
      }

      // The provider can't cross the bridge, so only an enabled marker goes into the
      // setup map; the JS listener itself must be installed here, before setup() captures it.
      // Installed regardless of enablePush: an opted-out app's only setup() call comes from
      // replay/error-tracking, and native ignores a second — skip here and subscriptions stay
      // unauthenticated for the process. Inert while opted out, since native only mints on a
      // subscription request, which its own opt-out flag blocks.
      let pushIdentityProviderEnabled = false
      if (options?.pushIdentityProvider) {
        OptionalReactNativePlugin.setPushIdentityProvider(options.pushIdentityProvider)
        pushIdentityProviderEnabled = true
      }

      // Under v2 trigger groups JS owns replay, so native must not start (or, after a JS pause,
      // restart) the recorder from its own remote config: JS starts it with startRecording().
      const nativeAutoStart = enableSessionReplay && this._sessionReplayTriggerGroups === null
      nativeSessionOwner = this
      // Other clients can have joined or left since the config above was built.
      const nativeNetwork = onNativeSetup(this._replayNetworkClient, {
        startOrder: enableSessionReplay ? startOrder : undefined,
        captureNetworkTelemetry,
        networkCaptureOffLocally,
      })
      Object.assign(sdkReplayConfig, nativeNetwork.settings)
      const pluginConfig = {
        sessionReplay: {
          enabled: nativeAutoStart,
          sdkReplayConfig,
          decideReplayConfig: cachedSessionReplayConfig,
        },
        errorTracking: {
          nativeAutocapture: nativeErrorAutocapture.nativeCrashes,
          androidNdkCrashes: nativeErrorAutocapture.androidNdkCrashes,
          exceptionSteps: this._errorTracking.getNativePluginExceptionStepsConfig(),
          // Tells native to drop its fatal JS crash report only after markFatalExceptionHandled().
          fatalExceptionMarker: true,
        },
        // Always sent, even when push init isn't the reason we're here: the native
        // defaults are true, so an explicit opt-out must reach the native config.
        push: {
          capturePushNotificationSubscriptions: options?.capturePushNotificationSubscriptions ?? true,
          capturePushNotificationOpened: options?.capturePushNotificationOpened ?? true,
          pushIdentityProviderEnabled,
        },
        ...(options?.rageClickConfig && { rageClick: options.rageClickConfig }),
      }
      onNativeSession(String(sessionId))
      const setupResult: unknown = await OptionalReactNativePlugin.setup(String(sessionId), sdkOptions, pluginConfig)
      nativeNetwork.onAnswer(setupResult)
      this._warnIfReplayNetworkCaptureNotApplied(setupResult)
      // Native resolves its own persisted opt-out over the config value passed above, so an
      // earlier optIn() keeps winning and sdkOptions.optOut alone can't opt a user back out.
      // Only an explicit optOut()/optIn() overwrites it, so re-assert JS consent every setup.
      await OptionalReactNativePlugin.setOptOut(this.optedOut)
      await this._syncNativeReplayNetworkState()
      // A fresh native instance has no minimum override; give it one before it records.
      this._lastSentMinimumDurationMs = undefined
      await this._sendNativeMinimumDuration()
      if (wasSessionReplayEnabled) {
        // if somehow the SDK is already enabled with a different sessionId, we reset it
        this._resetSessionId(OptionalReactNativePlugin, String(sessionId))
      }
      this._currentSessionId = sessionId
      if (enableSessionReplay) {
        this._sessionReplayNativeInitialized = true
        this._refreshNativeSessionReplayDebugProperties()
        this._logger.info(`Session replay started with sessionId ${sessionId}.`)
        // Moves native onto a session rotated while setup was in flight, e.g. by optIn().
        this.getSessionId()
      }
      if (enableNativeErrorTracking) {
        this._nativeErrorTrackingInitialized = true
        this._errorTracking.onNativeErrorTrackingReady()
        this._logger.info('Native error tracking started.')
      }
      if (enablePush) {
        this._pushNativeInitialized = true
        this._logger.info('Push notification native support started.')
      }
      if (enableFatalJsCapture) {
        this._fatalJsCaptureNativeInitialized = true
        this._logger.info('Native durable capture for fatal JavaScript exceptions started.')
      }
      if (enableAdopt) {
        this._earlyNativeAdoptedInitialized = true
      }
      return true
    } catch (e) {
      if (nativeSessionOwner === this && !this._isNativePluginInitialized()) {
        nativeSessionOwner = undefined
      }
      this._logger.error(`Native PostHog plugin failed to start: ${e}.`)
      return false
    }
  }

  private async startSessionReplay(
    options?: PostHogOptions,
    cachedRemoteConfig?: Omit<PostHogRemoteConfig, 'surveys'>
  ): Promise<void> {
    this._enableSessionReplay = options?.enableSessionReplay
    this._sessionReplayOptions = options

    await this._evaluateAndStartSessionReplay(cachedRemoteConfig)
  }

  /**
   * Decides whether session replay should be recording (replay enabled AND the linked
   * flag, if any, on for the current user) and arms or pauses the native recorder to match.
   *
   * Runs at startup and on every feature flags load/reload (identify(), reset(),
   * reloadFeatureFlags()), so recording starts, resumes, or pauses on identity changes
   * without an app restart. `_sessionReplayRecordingActive` dedups repeated answers, and
   * the init guards prevent double-starts. When replay is off, the native plugin is still
   * initialized for native error tracking (both share one native instance).
   *
   * Pausing requires a real "flag off": core keeps the previous flag values across
   * quota-limited/failed reloads, so a transient error never pauses a recording. Right
   * after reset() the flags are genuinely unknown and pausing is the intended outcome.
   *
   * Evaluations are serialized so concurrent flags reloads run one at a time.
   */
  private _evaluateAndStartSessionReplay(
    cachedRemoteConfig?: Omit<PostHogRemoteConfig, 'surveys'>,
    freshSession: boolean = false
  ): Promise<void> {
    this._sessionReplayEvalChain = this._sessionReplayEvalChain
      .catch(() => {})
      .then(() => this._evaluateAndStartSessionReplayInternal(cachedRemoteConfig, freshSession))
    return this._sessionReplayEvalChain
  }

  private async _evaluateAndStartSessionReplayInternal(
    cachedRemoteConfig?: Omit<PostHogRemoteConfig, 'surveys'>,
    // Set for the evaluation after the user opts back in (optIn() or reset()): restarts replay the
    // app wanted, or stops a recorder posthog-ios optIn() restarted unless the app started one since.
    freshSession: boolean = false
  ): Promise<void> {
    if (this._isShutDown) {
      return
    }
    const startOrder = nextReplayStart()
    // This evaluation supersedes a pending retry; a failed start below schedules the next one.
    clearTimeout(this._automaticStartRetry?.timer)
    if (this._automaticStartRetry) {
      this._automaticStartRetry.timer = undefined
    }
    const options = this._sessionReplayOptions
    const enableNativeErrorTracking = this._isAutocaptureNativeErrors(options)
    const enablePush = this._isPushNativeEnabled(options)
    const enableFatalJsCapture = this._isFatalJsCaptureNativeEnabled()
    const enableAdopt = this._adoptsEarlyNative()
    // On the re-arm path (flags reloaded after identify/reset) cachedRemoteConfig
    // isn't passed in, so fall back to the persisted remote config for capture gating.
    const remoteConfig =
      cachedRemoteConfig ??
      this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig)

    if (!this._isEnableSessionReplay()) {
      // With replay disabled, only the app can have wanted it, so opt-in restarts it through the
      // manual-start path, unless the app has started one since. optOut() cancels every start
      // request, so any request other than a restore was made after the opt-in.
      const startRequest = this._manualRecordingStartRequest
      const restoreAppRecording =
        freshSession &&
        !this.optedOut &&
        this._sessionReplayWanted &&
        !this._sessionReplayStartedByApp &&
        (startRequest === undefined || startRequest.awaitEventTrigger === true)
      this._logger.info('Session replay is not enabled.')
      const cachedReplayConfig = (this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) ?? {}) as {
        [key: string]: JsonType
      }
      const triggerGroups = parseSessionRecordingTriggerGroups(cachedReplayConfig, this._logger)
      // Replay off: only a recording the app wants waits on event triggers, so a matching event
      // retries its pending start below. Otherwise disarm them so the capture hook stays inert.
      // Trigger groups replace event triggers, so those stay disarmed under a v2 config.
      this._sessionReplayEventTriggers =
        this._sessionReplayWanted && triggerGroups === null
          ? this._parseEventTriggers(cachedReplayConfig['eventTriggers'])
          : []
      // A recording the app started keeps its groups armed: they set its minimum duration, and a
      // group activating later can lower it. So does a start they hold, which a matching event
      // resumes. Otherwise the groups only gate a start, so disarm them.
      const appRecordingGroups =
        triggerGroups !== null &&
        (this._sessionReplayStartedByApp || this._manualRecordingStartRequest?.heldByGroups === true) &&
        !this.optedOut
      if (appRecordingGroups) {
        const decision = this._evaluateTriggerGroups(triggerGroups, false)
        if (decision.shouldRecord) {
          await this._syncNativeMinimumDuration(decision)
        } else {
          // The groups hold the app's recording as they hold its start: the pending request below
          // stops native, and a later activation resumes it. A start the app made since stays.
          this._sessionReplayStartedByApp = false
          this._manualRecordingStartRequest ??= {
            startOrder: this._appReplayStartOrder,
            pending: true,
            retryCount: 0,
            resumeCurrent: true,
            appRecording: true,
          }
        }
      } else {
        this._sessionReplayTriggerGroups = null
        this._unregisterTriggerGroupsDebugProperties()
      }
      if (restoreAppRecording) {
        await this._syncNativeMinimumDuration(null)
        await this._restoreAppRecording()
      } else {
        let stopped: boolean | undefined
        if (!this.optedOut && this._isProjectDisabledAppRecording(remoteConfig)) {
          stopped = await this._stopProjectDisabledAppRecording()
        } else if (
          // Opt-out ends any recording, including one the app started by hand. Opt-in stops the
          // recorder posthog-ios optIn() restarts when it reinstalls its integrations, unless the
          // app has started one since.
          this._sessionReplayNativeInitialized &&
          (this.optedOut || (freshSession && !this._sessionReplayStartedByApp))
        ) {
          stopped = await this._stopSessionRecording(this.optedOut)
        }
        // After the stop: lowering the minimum while recording would release the held buffer.
        if (!appRecordingGroups && stopped !== false) {
          await this._syncNativeMinimumDuration(null)
        }
      }
      if (enableNativeErrorTracking || enablePush || enableFatalJsCapture || enableAdopt) {
        await this.initializeNativePlugin(options, remoteConfig, false)
      }
      const request = this._manualRecordingStartRequest
      if (request?.pending && !restoreAppRecording) {
        await this._attemptManualRecordingStart(request)
      }
      return
    }

    const cachedSessionReplayConfig = (this.getPersistedProperty(PostHogPersistedProperty.SessionReplay) ?? {}) as {
      [key: string]: JsonType
    }

    let recordingActive: boolean
    let triggerGroupsDecision: SessionReplayTriggerGroupsDecision | null = null
    const triggerGroups = parseSessionRecordingTriggerGroups(cachedSessionReplayConfig, this._logger)
    this._replayEvaluatedSessionId = super.getSessionId()
    // Core drops the cached replay config both before the first fetch and for an explicit project
    // disable. Only the cached /config tells them apart: without this, a disabled project reads as
    // unrestricted v1 and any later evaluation (flags reload, rotation, restart) starts native.
    const projectDisabled = this._isReplayDisabledForProject(remoteConfig)

    // On a first launch nothing says whether the project is v1 or v2, so starting native here would
    // record under v1 gates that v2 may then override. Wait for the config.
    const replayConfigUnknown = this._isReplayConfigUnknown(remoteConfig)

    // A start the app made before the config loaded goes first, so the gates below see its recording.
    const request = this._manualRecordingStartRequest
    if (!replayConfigUnknown && request?.pending && request.awaitReplayConfig) {
      await this._attemptManualRecordingStart(request)
    }

    if (replayConfigUnknown) {
      this._logger.info('Session replay waits for the remote config before it starts.')
      this._sessionReplayEventTriggers = []
      this._sessionReplayTriggerGroups = null
      this._unregisterTriggerGroupsDebugProperties()
      recordingActive = false
    } else if (projectDisabled) {
      this._logger.info('Session replay is disabled for the project.')
      this._sessionReplayEventTriggers = []
      this._sessionReplayTriggerGroups = null
      this._unregisterTriggerGroupsDebugProperties()
      recordingActive = false
    } else if (triggerGroups) {
      this._sessionReplayEventTriggers = []
      const decision = this._evaluateTriggerGroups(triggerGroups, false)
      this._logger.info(
        `Session replay trigger groups v2 (${decision.groupsCount} groups): ` +
          `record=${decision.shouldRecord}, pending=${decision.hasPendingGroups}, ` +
          `minDurationMs=${decision.minDurationMs ?? 'none'}, matched=${JSON.stringify(decision.matchedGroups)}.`
      )
      recordingActive = decision.shouldRecord
      triggerGroupsDecision = decision
    } else {
      this._sessionReplayTriggerGroups = null
      this._unregisterTriggerGroupsDebugProperties()
      recordingActive = this._isSessionReplayLinkedFlagActive(cachedSessionReplayConfig)

      // Event triggers: replay records only once the client captures an event whose name matches a
      // configured trigger, and stays active for the rest of that session. Cache the armed triggers in
      // memory for the capture hot path (processBeforeEnqueue), then AND the activation into the gate —
      // an unfired trigger blocks recording exactly like an unsatisfied linked flag (restrictive AND).
      const eventTriggers = this._parseEventTriggers(cachedSessionReplayConfig['eventTriggers'])
      this._sessionReplayEventTriggers = eventTriggers

      if (eventTriggers.length > 0) {
        const activated = this._areV1EventTriggersOpen(cachedSessionReplayConfig)
        if (!activated) {
          recordingActive = false
        }
        this._logger.info(
          `Session replay event triggers configured (${eventTriggers.length}); activated: ${activated}.`
        )
      }
    }

    // Consent overrides every other gate (linked flag, event triggers). It gates recording, not native
    // setup: native still comes up armed (it carries the push identity provider and its own opt-out
    // flag), so replay can start on optIn() without a restart, but nothing records until then.
    if (this.optedOut) {
      if (!this._sessionReplayNativeInitialized) {
        await this.initializeNativePlugin(options, remoteConfig, !replayConfigUnknown)
      }
      // Also ends a manual recording, which _sessionReplayRecordingActive doesn't track.
      const stopped = this._sessionReplayNativeInitialized ? await this._stopSessionRecording(true) : undefined
      // After a stop that held: lowering the minimum while recording would release the held buffer.
      if (stopped !== false) {
        await this._syncNativeMinimumDuration(null)
      }
      // Mark the recorder stopped only when opt-in should restart it, so the opt-in evaluation starts it
      // if the gates above pass. Otherwise _sessionReplayRecordingActive is left as it was, so opt-in
      // doesn't restart a recording the app stopped.
      if (this._sessionReplayWanted) {
        this._sessionReplayRecordingActive = false
      }
      return
    }

    // The app stopped replay, so it stays stopped until it starts it again, whatever the gates say.
    // Also undoes the restart native optIn() makes when it reinstalls its integrations. Once native
    // confirms the stop, later reloads skip it; a failed stop is retried on the next evaluation.
    if (this._isReplayExplicitlyStopped()) {
      let stopped: boolean | undefined
      if (this._sessionReplayNativeInitialized && (freshSession || this._sessionReplayRecordingActive !== false)) {
        stopped = await this._stopSessionRecording(true)
        this._sessionReplayRecordingActive = !stopped
      } else {
        this._sessionReplayRecordingActive = false
      }
      if (stopped !== false) {
        await this._syncNativeMinimumDuration(triggerGroupsDecision)
      }
      this._sessionReplayStartFailed = false
      if (enableNativeErrorTracking || enablePush || enableFatalJsCapture || enableAdopt) {
        await this.initializeNativePlugin(options, remoteConfig, false)
      }
      return
    }

    if (recordingActive) {
      await this._syncNativeMinimumDuration(triggerGroupsDecision)
      if (this._sessionReplayRecordingActive === true) {
        // Already recording — nothing to do.
        return
      }
      // Record the actual outcome; on failure it stays false so the next reload retries.
      // (Already initialized means replay was paused by an earlier flag-off, so resume it.)
      if (this._sessionReplayNativeInitialized) {
        this._sessionReplayRecordingActive = await this._startSessionRecording(true, startOrder, true)
      } else {
        // setup() leaves native replay off under trigger groups, so start it explicitly.
        const startAfterSetup = this._sessionReplayTriggerGroups !== null && !this._isNativePluginInitialized()
        const initialized = await this.initializeNativePlugin(options, remoteConfig, true, false, startOrder)
        this._sessionReplayRecordingActive =
          initialized && startAfterSetup ? await this._startSessionRecording(true, startOrder, true) : initialized
      }
      this._sessionReplayStartFailed = this._sessionReplayRecordingActive !== true
      if (this._sessionReplayStartFailed) {
        this._scheduleAutomaticStartRetry()
      } else {
        this._cancelAutomaticStartRetry()
      }
    } else {
      this._logger.info('Session replay disabled.')
      // The next wanted start gets a fresh retry budget.
      this._cancelAutomaticStartRetry()
      // A start native refused still lifts its stop hold, so native may have resumed on its own
      // once its flags arrived: stop it as well.
      const startFailed = this._sessionReplayStartFailed
      const wasActive = this._sessionReplayRecordingActive === true
      this._sessionReplayStartFailed = false

      let stopped: boolean | undefined
      if (this._isProjectDisabledAppRecording(remoteConfig)) {
        stopped = await this._stopProjectDisabledAppRecording()
        this._sessionReplayRecordingActive = wasActive && !stopped
      } else if (wasActive || (startFailed && this._sessionReplayNativeInitialized)) {
        // Linked flag turned off — pause so a gated-off user isn't recorded. If the native stop
        // fails, keep whichever flag was set so the next reload retries: marking a refused start
        // active would turn the next flag-on into "Already recording" and never start it.
        stopped = await this._stopSessionRecording()
        this._sessionReplayRecordingActive = wasActive && !stopped
        this._sessionReplayStartFailed = !wasActive && !stopped
      } else {
        // posthog-ios optIn() restarts the recorder, so opt-in ends any recording the app hasn't
        // started since.
        if (freshSession && !this._sessionReplayStartedByApp && this._sessionReplayNativeInitialized) {
          stopped = await this._stopSessionRecording()
        }
        this._sessionReplayRecordingActive = false
      }
      // After a stop that held: lowering the minimum while recording would release the held buffer.
      if (stopped !== false) {
        await this._syncNativeMinimumDuration(triggerGroupsDecision)
      }

      if (enableNativeErrorTracking || enablePush || enableFatalJsCapture || enableAdopt) {
        await this.initializeNativePlugin(options, remoteConfig, false)
      }
    }
  }

  // Calls the plugin directly: _enqueueNative waits on the evaluation chain this runs in.
  private async _syncNativeMinimumDuration(decision: SessionReplayTriggerGroupsDecision | null): Promise<void> {
    // Under v2 a missing minimum is 0, not null: null would let native apply the project's flat minimum.
    this._nativeMinimumDurationMs = decision ? (decision.minDurationMs ?? 0) : null
    if (!OptionalReactNativePlugin?.setSessionReplayMinimumDuration) {
      this._warnMinimumDurationUnsupported()
      return
    }
    if (this._isNativePluginInitialized()) {
      await this._sendNativeMinimumDuration()
    }
  }

  private _warnMinimumDurationUnsupported(): void {
    if (this._nativeMinimumDurationMs && !this._minimumDurationUnsupportedWarned) {
      this._minimumDurationUnsupportedWarned = true
      this._logger.warn(
        'Session replay trigger group minimum duration requires a newer @posthog/react-native-plugin and is ignored.'
      )
    }
  }

  private async _sendNativeMinimumDuration(): Promise<void> {
    const minimumDurationMs = this._nativeMinimumDurationMs
    const plugin = OptionalReactNativePlugin
    if (
      !plugin?.setSessionReplayMinimumDuration ||
      !this._isNativeSessionOwner() ||
      minimumDurationMs === this._lastSentMinimumDurationMs
    ) {
      return
    }
    try {
      // False on a native build that predates the method, which an OTA-updated bundle can run on.
      if (!(await plugin.setSessionReplayMinimumDuration(minimumDurationMs))) {
        this._warnMinimumDurationUnsupported()
        return
      }
      this._lastSentMinimumDurationMs = minimumDurationMs
    } catch (e) {
      this._logger.error(`Failed to set the session replay minimum duration: ${e}`)
    }
  }

  // Native refuses a start until its remote config loads. Flags reloads and matching events retry
  // too, but neither may come, so retry on a timer through the evaluation chain. Only a timer firing
  // spends the budget: those other evaluations clear the timer and re-arm it at the same delay.
  private _scheduleAutomaticStartRetry(): void {
    if (this._isShutDown) {
      return
    }
    const retry = (this._automaticStartRetry ??= { attempts: 0 })
    const delay = MANUAL_RECORDING_START_RETRY_DELAYS_MS[retry.attempts]
    if (retry.timer !== undefined || delay === undefined) {
      return
    }
    retry.timer = safeSetTimeout(() => {
      retry.timer = undefined
      if (this._automaticStartRetry === retry && !this._isShutDown) {
        if (!this._isNativeSessionOwner()) {
          this._cancelAutomaticStartRetry()
          return
        }
        retry.attempts++
        void this._evaluateAndStartSessionReplay()
      }
    }, delay)
  }

  private _cancelAutomaticStartRetry(): void {
    clearTimeout(this._automaticStartRetry?.timer)
    this._automaticStartRetry = undefined
  }

  // Set by stopSessionRecording(), cleared by startSessionRecording().
  private _isReplayExplicitlyStopped(): boolean {
    return !this._sessionReplayWanted && !this._sessionReplayStartedByApp
  }

  // Runs on _sessionReplayEvalChain. Resumes the current session, which optIn() or reset() already
  // rotated, waits for an event trigger in that session, and retries like a manual start.
  private _restoreAppRecording(): Promise<boolean> {
    this._cancelManualRecordingStart()
    const request: ManualRecordingStartRequest = {
      startOrder: this._appReplayStartOrder,
      pending: false,
      retryCount: 0,
      resumeCurrent: true,
      awaitEventTrigger: true,
    }
    this._manualRecordingStartRequest = request
    return this._attemptManualRecordingStart(request)
  }

  // Whether the cached linked flag lets replay record. If the Flags API has not returned yet,
  // replay starts with the default config.
  private _isSessionReplayLinkedFlagActive(cachedSessionReplayConfig: { [key: string]: JsonType }): boolean {
    const featureFlags = this.getKnownFeatureFlags() ?? {}
    const cachedFeatureFlags = (featureFlags as { [key: string]: FeatureFlagValue }) ?? {}

    this._logger.info('Session replay feature flags from flags cached config:', JSON.stringify(cachedFeatureFlags))

    const linkedFlagTrigger = this._linkedFlagTriggerStatus(cachedSessionReplayConfig['linkedFlag'], cachedFeatureFlags)
    this._logger.info(linkedFlagTrigger.message)
    const recordingActive = linkedFlagTrigger.status !== 'trigger_pending'

    return recordingActive
  }

  // The one null-property cleanup for enqueue(), sendImmediate() and events restored from a 4.x queue.
  protected normalizeMessage(message: PostHogEventProperties): PostHogEventProperties {
    const normalized = super.normalizeMessage(message)
    return withoutNullProperties(normalized) ?? normalized
  }

  /**
   * Capture chokepoint for session-replay event triggers. Every captured event (capture, $screen,
   * autocapture, lifecycle) passes through here. Chains to super first so `before_send` still runs;
   * when a surviving event's name matches an armed trigger and the session hasn't activated yet, it
   * activates replay for the session and kicks a re-evaluation that starts native recording. The
   * trigger check never drops an event or throws into the capture path. It also stamps the replay
   * debug keys and gates the optional bundle to one accepted eligible event per
   * REPLAY_DEBUG_PROPERTIES_INTERVAL_MS.
   */
  // `deferEventTrigger` leaves the replay event trigger to the caller, which checks it once the event is queued.
  protected processBeforeEnqueue(
    message: PostHogEventProperties,
    deferEventTrigger = false
  ): PostHogEventProperties | null {
    const claimedBundle = this._claimReplayDebugBundle(message)
    let accepted = false
    try {
      this._stampReplayDebugProperties(message, claimedBundle)
      const observation = this._fatalCaptureObservation
      const isObservedFatal =
        observation !== undefined && message.uuid === observation.eventUuid && message.event === '$exception'
      const processed = super.processBeforeEnqueue(message)
      let backdated = false
      if (processed) {
        try {
          backdated = this._stripDebugPropertiesIfBackdated(processed)
        } catch (e) {
          this._logger.error(`Session replay debug property strip failed: ${e}.`)
        }
      }
      let suppress = false
      if (isObservedFatal && processed && observation) {
        // The final, before_send-accepted payload. Offer it to the native SDK here rather than
        // after enqueueing: if native takes ownership the JS copy must never reach the queue,
        // and if the payload cannot be built we must still fall through to the JS queue. Both
        // outcomes have to be decided in this one step or the exception can end up in neither
        // queue, or in both.
        try {
          // Native runs its own debug-property builder on the handed-off event, so the JS
          // snapshot is stripped to keep one consistent map on the event. The JS queue copy,
          // used when native declines, keeps it.
          const nativeProperties = withoutDebugProperties(processed.properties)
          // Native reads a missing `$process_person_profile` or `$is_identified` by its own person
          // state, which knows nothing of JS identity, so both are sent explicitly. The person
          // processing is the event's `process_person_profile` option, which wins over the property
          // as on capture v1, else the property, else `true`, since PostHog processes the person
          // when both are missing. An event without `$is_identified` (a caller or registered null,
          // or a `before_send` that removed it) hands native a null, which native omits as the JS
          // queue does.
          const eventOptions = isObject(processed.options) ? (processed.options as PostHogEventProperties) : {}
          const properties =
            isObject(nativeProperties) && !Array.isArray(nativeProperties)
              ? (nativeProperties as PostHogEventProperties)
              : undefined
          const nativePayload = {
            ...processed,
            properties: properties
              ? {
                  ...properties,
                  $process_person_profile:
                    eventOptions.process_person_profile ?? properties['$process_person_profile'] ?? true,
                }
              : nativeProperties,
          }
          const cleanedPayload = withoutNullProperties(nativePayload) ?? nativePayload
          observation.nativeCapture = observation.prepareNativeCapture(
            properties
              ? {
                  ...cleanedPayload,
                  properties: {
                    ...(cleanedPayload.properties as PostHogEventProperties),
                    $is_identified: properties['$is_identified'] ?? null,
                  },
                }
              : cleanedPayload
          )
        } catch (e) {
          this._logger.warn(`Fatal exception payload could not be prepared for native capture: ${e}`)
          observation.nativeCapture = undefined
        }
        suppress = observation.nativeCapture !== undefined
        observation.queued = !suppress
      }
      try {
        if (!deferEventTrigger) {
          this._maybeActivateEventTrigger(processed?.['event'])
        }
        this._refreshStaleNativeStatus()
      } catch (e) {
        this._logger.error(`Session replay event trigger check failed: ${e}.`)
      }
      if (!deferEventTrigger) {
        this._maybeActivateTriggerGroupsSafely(processed?.['event'], processed?.['properties'])
      }
      accepted = processed !== null && !suppress && !backdated
      return suppress ? null : processed
    } finally {
      this._settleReplayDebugBundleClaim(claimedBundle, accepted)
    }
  }

  // Eligibility is decided on the name passed to capture, before `before_send` can rename it.
  // Only one claim is outstanding at a time and it never expires by age, so a capture nested in
  // `before_send` cannot also carry the bundle.
  private _claimReplayDebugBundle(message: PostHogEventProperties): boolean {
    const claimed =
      isReplayDebugEvent(message.event) &&
      !this._isSessionReplayOff() &&
      !this._replayDebugBundleClaimed &&
      (this._replayDebugBundleAcceptedAt === undefined ||
        Date.now() - this._replayDebugBundleAcceptedAt >= REPLAY_DEBUG_PROPERTIES_INTERVAL_MS) &&
      !this._isBackdatedBeforeSession(message)
    if (claimed) {
      this._replayDebugBundleClaimed = true
    } else if (message.event === '$snapshot') {
      message.properties = withoutDebugProperties(message.properties)
    }
    return claimed
  }

  // The window starts when the carrying event is accepted, after `before_send` returned.
  private _settleReplayDebugBundleClaim(claimed: boolean, accepted: boolean): void {
    if (!claimed) {
      return
    }
    this._replayDebugBundleClaimed = false
    if (accepted) {
      this._replayDebugBundleAcceptedAt = Date.now()
    }
  }

  /**
   * Capture a fatal exception and decide which queue owns it. The native SDK persists a
   * fatal `$exception` synchronously, so when it is available it takes the event and the JS
   * queue copy is dropped; otherwise the event stays in the JS queue as usual.
   */
  private _captureFatalAndChooseOwner(
    eventUuid: string,
    prepareNativeCapture: (queued: PostHogEventProperties) => (() => Promise<void>) | undefined,
    capture: () => unknown
  ): { queued: boolean; nativeCapture?: () => Promise<void> } {
    const observation: NonNullable<PostHog['_fatalCaptureObservation']> = {
      eventUuid,
      prepareNativeCapture,
      queued: false,
    }
    const previousObservation = this._fatalCaptureObservation
    this._fatalCaptureObservation = observation
    try {
      capture()
    } finally {
      this._fatalCaptureObservation = previousObservation
    }
    return { queued: observation.queued, nativeCapture: observation.nativeCapture }
  }

  private _isBackdatedBeforeSession(message: PostHogEventProperties): boolean {
    const sessionStart = this.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp)
    if (typeof sessionStart !== 'number' || sessionStart <= 0) {
      return false
    }
    const timestamp = message.timestamp
    const eventTime =
      timestamp instanceof Date ? timestamp.getTime() : typeof timestamp === 'string' ? Date.parse(timestamp) : NaN
    return !Number.isNaN(eventTime) && eventTime < sessionStart
  }

  private _stripDebugPropertiesIfBackdated(message: PostHogEventProperties): boolean {
    if (!this._isBackdatedBeforeSession(message)) {
      return false
    }
    message.properties = withoutDebugProperties(message.properties)
    return true
  }

  private _maybeActivateEventTrigger(eventName: unknown): void {
    if (this._sessionReplayEventTriggers.length === 0 || typeof eventName !== 'string') {
      return
    }
    if (!this._sessionReplayEventTriggers.includes(eventName)) {
      return
    }
    // getSessionId() rotates an expired SDK session here, with native following, when a caller
    // `$session_id` kept the capture path from reading it.
    const sessionId = this.getSessionId()
    if (!sessionId) {
      return
    }
    // Already activated AND the native recorder is confirmed running — nothing to do. If activation
    // was persisted but a prior start failed (recording still inactive), fall through to re-kick the
    // evaluation so a later matching event retries the native start instead of staying stuck.
    if (this._isEventTriggerActivatedForSession(sessionId) && this._sessionReplayRecordingActive === true) {
      return
    }
    if (!this._isEventTriggerActivatedForSession(sessionId)) {
      this.setPersistedProperty(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession, sessionId)
      this._logger.info(`Session replay event trigger '${eventName}' activated for session ${sessionId}.`)
    }
    // Re-evaluate so the native recorder starts; fire-and-forget keeps the capture path synchronous.
    // Serialized through _sessionReplayEvalChain, so this never races a concurrent evaluation.
    void this._evaluateAndStartSessionReplay()
    this._refreshNativeSessionReplayDebugProperties()
  }

  private _parseEventTriggers(value: JsonType | undefined): string[] {
    if (!Array.isArray(value)) {
      return []
    }
    return value.filter((entry): entry is string => typeof entry === 'string')
  }

  private _maybeActivateTriggerGroupsSafely(eventName: unknown, eventProperties: unknown): void {
    try {
      this._maybeActivateTriggerGroups(eventName, eventProperties)
    } catch (e) {
      this._logger.error(`Session replay trigger group check failed: ${e}.`)
    }
  }

  private _maybeActivateTriggerGroups(eventName: unknown, eventProperties: unknown): void {
    if (typeof eventName !== 'string') {
      return
    }
    const properties = isObject(eventProperties) ? eventProperties : undefined
    const personProperties = this.getPersistedProperty<Record<string, unknown>>(
      PostHogPersistedProperty.PersonProperties
    )
    // Only an event that matches a group reads the SDK session, which records activity and rotates an
    // expired session, with native following, when a caller `$session_id` kept the capture path from
    // reading it. Any other event uses the stored id and leaves the SDK session alone.
    const sessionId =
      this._sessionReplayTriggerGroups !== null &&
      this._triggerGroupsEvaluator.matchesAny(eventName, properties, personProperties)
        ? this.getSessionId()
        : (this.getPersistedProperty<string>(PostHogPersistedProperty.SessionId) ?? '')
    this._triggerGroupsEvaluator.rememberScreen(sessionId, eventName, properties)
    if (this._sessionReplayTriggerGroups === null) {
      return
    }
    // A stopped recording activates nothing until the app starts it again.
    if (this._isReplayExplicitlyStopped()) {
      return
    }
    if (!sessionId) {
      return
    }
    const result = this._triggerGroupsEvaluator.onEvent(sessionId, eventName, properties, personProperties)
    if (!result.anyMatched) {
      return
    }
    if (result.newlyActivated) {
      this.setPersistedProperty(
        PostHogPersistedProperty.SessionReplayTriggerGroupsActivation,
        this._triggerGroupsEvaluator.getActivation()
      )
    } else if (!this._sessionReplayStartFailed && !this._isManualStartRetryable()) {
      // Nothing changed: recording is already on, or off for a reason another match can't fix
      // (the group sampled out, another leg pending). Only a start native refused, automatic or
      // manual, is worth retrying.
      return
    }
    void this._evaluateAndStartSessionReplay()
  }

  private _isManualStartRetryable(): boolean {
    const request = this._manualRecordingStartRequest
    return !!request?.pending && !request.heldByGroups
  }

  // Runs where recording is decided for a session, with the session id read there, so the screen
  // the app is already on counts for a session that started without a $screen event.
  private _checkTriggerGroupsScreen(sessionId: string, explicitStart: boolean): void {
    // A stopped recording activates nothing until the app starts it again.
    if (!sessionId || this._isReplayExplicitlyStopped()) {
      return
    }
    const personProperties = this.getPersistedProperty<Record<string, unknown>>(
      PostHogPersistedProperty.PersonProperties
    )
    // Core stores a new object for each replay config it receives, so a different one is a groups
    // load. One that arrives while replay is stopped stays unseen here, for the next start.
    const replayConfig = this.getPersistedProperty(PostHogPersistedProperty.SessionReplay)
    const groupsLoaded = replayConfig !== this._triggerGroupsScreenCheckedConfig
    this._triggerGroupsScreenCheckedConfig = replayConfig
    const evaluator = this._triggerGroupsEvaluator
    const newlyActivated = groupsLoaded
      ? evaluator.checkScreenOnGroupsLoad(sessionId, personProperties)
      : explicitStart
        ? evaluator.checkScreenOnStart(sessionId, personProperties)
        : evaluator.checkScreenOnNewSession(sessionId, personProperties)
    if (newlyActivated) {
      this.setPersistedProperty(
        PostHogPersistedProperty.SessionReplayTriggerGroupsActivation,
        this._triggerGroupsEvaluator.getActivation()
      )
    }
  }

  private _registerTriggerGroupsDebugProperties(sessionId: string, decision: SessionReplayTriggerGroupsDecision): void {
    this.registerForSession({
      $sdk_debug_replay_remote_trigger_matching_config: 'v2_trigger_groups',
      $sdk_debug_replay_trigger_groups_count: decision.groupsCount,
      $sdk_debug_replay_matched_recording_trigger_groups: decision.matchedGroups,
    })
    this._triggerGroupsDebugSessionId = sessionId
  }

  private _unregisterTriggerGroupsDebugProperties(): void {
    if (this._triggerGroupsDebugSessionId === undefined) {
      return
    }
    for (const key of TRIGGER_GROUPS_DEBUG_PROPERTIES) {
      this.unregisterForSession(key)
    }
    this._triggerGroupsDebugSessionId = undefined
  }

  private _isEventTriggerActivatedForSession(sessionId: string): boolean {
    return this.getPersistedProperty(PostHogPersistedProperty.SessionReplayEventTriggerActivatedSession) === sessionId
  }

  private async captureAppLifecycleEvents(): Promise<void> {
    const appBuild = this._appProperties.$app_build
    const appVersion = this._appProperties.$app_version

    const isMemoryPersistence = this._persistence === 'memory'

    const properties: PostHogEventProperties = {}

    if (!isMemoryPersistence) {
      const prevAppBuild = this.getPersistedProperty(PostHogPersistedProperty.InstalledAppBuild) as string | undefined
      const prevAppVersion = this.getPersistedProperty(PostHogPersistedProperty.InstalledAppVersion) as
        | string
        | undefined

      if (!appBuild || !appVersion) {
        this._logger.warn(
          'PostHog could not track installation/update/open, as the build and version were not set. ' +
            'This can happen if some dependencies are not installed correctly, or if you have provided' +
            'customAppProperties but not included $app_build or $app_version.'
        )
      }
      if (appBuild) {
        const installProperties = {
          ...properties,
          ...maybeAdd('$react_native_version', getReactNativeVersion()),
        }
        if (!prevAppBuild) {
          // new app install
          this.capture('Application Installed', installProperties)
        } else if (prevAppBuild !== appBuild) {
          // $app_version and $app_build are already added in the common event properties
          // app updated
          this.capture('Application Updated', {
            ...maybeAdd('previous_version', prevAppVersion),
            ...maybeAdd('previous_build', prevAppBuild),
            ...installProperties,
          })
        }
      }
    } else {
      this._logger.warn(
        'PostHog was initialised with persistence set to "memory", capturing native app events (Application Installed and Application Updated) is not supported.'
      )
    }

    // getInitialURL() rejects on Android when reading the launch intent throws; that must not stop
    // Application Opened or the AppState listener below from being set up.
    let initialUrl: string | undefined
    try {
      initialUrl = (await Linking.getInitialURL()) ?? undefined
    } catch (e) {
      this._logger.warn('Could not read the initial URL for Application Opened:', e)
    }

    const launchProperties: PostHogEventProperties = {
      ...properties,
      from_background: false,
      ...maybeAdd('url', initialUrl),
    }

    // A launch in the background (background fetch, headless JS, or an Android cold start before the
    // activity resumes) captures its Application Opened at the first foreground, like posthog-ios and
    // posthog-android. A launch that was active and backgrounded during startup captures its Application
    // Opened and Application Backgrounded here. Repeated callbacks for the state the app is already in emit nothing.
    const isCurrentlyBackgrounded = AppState.currentState === 'background'
    let isLaunchOpenedPending = isCurrentlyBackgrounded && !this._hasBeenActive
    let isBackgrounded = isCurrentlyBackgrounded
    if (!isLaunchOpenedPending) {
      this.capture('Application Opened', launchProperties)
      if (isCurrentlyBackgrounded) {
        this.capture('Application Backgrounded')
      }
    }
    AppState.addEventListener('change', (state) => {
      if (state === 'active' && isBackgrounded) {
        isBackgrounded = false
        if (isLaunchOpenedPending) {
          isLaunchOpenedPending = false
          this.capture('Application Opened', launchProperties)
        } else {
          this.capture('Application Opened', { from_background: true })
        }
      } else if (state === 'background' && !isBackgrounded) {
        isBackgrounded = true
        this.capture('Application Backgrounded')
      }
    })
  }

  private async persistAppVersion(): Promise<void> {
    const appBuild = this._appProperties.$app_build
    const appVersion = this._appProperties.$app_version
    this.setPersistedProperty(PostHogPersistedProperty.InstalledAppBuild, appBuild)
    this.setPersistedProperty(PostHogPersistedProperty.InstalledAppVersion, appVersion)
  }
}
