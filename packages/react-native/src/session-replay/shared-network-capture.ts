import { raceWithTimeout } from '@posthog/core'
import type {
  PostHogReactNativePluginSetupResult,
  PostHogSessionReplayNetworkState,
} from '@posthog/react-native-plugin'
import { OptionalReactNativePlugin } from '../optional/OptionalPlugin'
import type { PostHogSessionReplayConfig } from '../types'
import { NATIVE_CALL_TIMEOUT_MS, isMacOS, isWeb } from '../utils'
import { type NetworkCaptureConfig, PostHogReplayNetworkCapture } from './network-capture'

const MAX_NATIVE_STATE_READS = 3

/** What the shared capture needs to know about a client. */
export interface ReplayNetworkClient {
  /** The project token and the host, separated by a NUL character. */
  readonly project: string
  readonly host: string
  getReplayConfig: () => PostHogSessionReplayConfig | undefined
  /** Whether replay is on for this client, by option or because the app started it. */
  wantsReplay: () => boolean
  isOptedOut: () => boolean
  getSnapshotEndpoint: () => string
  /** Passive read; must not touch session activity or rotate the session. */
  getPersistedSessionId: () => string | undefined
  getCachedRemoteConfig: () => unknown
  logWarning: (message: string) => void
}

interface SharedCapture {
  project: string
  controller: PostHogReplayNetworkCapture
  /**
   * The client whose settings apply: the last one that started the native recording, or until one did, a live client
   * with replay on. Without one nothing is recorded.
   */
  driver?: ReplayNetworkClient
  /** The client whose mask callback applies: the driver, or else the newest live client that has one. */
  maskClient?: ReplayNetworkClient
  stateEvents: number
  unsubscribe?: () => void
}

/** A stop by the app. */
export interface ReplayStop {
  readonly project: string
  readonly order: number
}

// Native is one instance per process that outlives a JS client, so capture belongs to the project and not to a client.
let capture: SharedCapture | undefined
// Set when the globals could not be patched. It is not tried again in this process.
let installFailed = false
// In creation order. A client leaves when it shuts down.
const liveClients = new Set<ReplayNetworkClient>()
// The /config that each project loaded in this process, from the last request that got one.
const loadedRemoteConfigs = new Map<string, { config: unknown; request: number }>()
let remoteConfigRequests = 0
// The projects whose recording is off in the last /config or /flags response that the SDK acted on in this process.
// A cached response never counts, and native does not either, because its own /config can be older.
const recordingOffProjects = new Set<string>()
// Numbers the starts and stops of all clients in the order they were made.
let replayCommands = 0
// Until native answers a stop or a later start lifts it, its project records nothing, whatever native reports.
const unansweredStops = new Set<ReplayStop>()
// The session JS last gave native: undefined before the first one, empty after endSession().
let nativeSessionId: string | undefined
// Sessions that a client ended while native can still be in them: no request starts being recorded there. The empty id is
// one as well then, because native puts a record without an id into the session it is in.
const endedSessions = new Set<string | undefined>()
// The project of the last setup(), or empty when native said that it keeps running for another one. Native keeps running
// for its project when the clients of that shut down.
let nativeProject: string | undefined
// Whether native can record network requests, for any project. Undefined until a setup() of this JS runtime tells: after a
// JS reload native still runs.
let nativeRecordsNetwork: boolean | undefined
// Set while a replay can lack network requests, because native recording is off for a mask callback and JS capture does
// not replace it.
let missingRequests: 'unreported' | 'reported' | undefined
// The clients that were told that their network options have no effect.
const toldNotApplied = new WeakSet<ReplayNetworkClient>()
// Counts the setup() calls, so that an answer from before the last one is not applied.
let nativeSetups = 0
// Live clients that add tracing headers, in creation order. Only the patch of the newest one is active.
const tracingClients = new Map<ReplayNetworkClient, { patchFetch: () => () => void; restore: () => void }>()
// Inactive tracing patches that another fetch wrapper may still cover.
const tracingRestores = new Set<() => void>()

export const hasJsNetworkCaptureOptions = (config: PostHogSessionReplayConfig | undefined): boolean =>
  config?.captureNetworkHeaders === true ||
  config?.captureNetworkBodies === true ||
  typeof config?.maskCapturedNetworkRequest === 'function'

export const hasNetworkCaptureBridge = (): boolean => {
  const plugin = OptionalReactNativePlugin
  if (
    !plugin ||
    typeof plugin.captureNetworkEvent !== 'function' ||
    typeof plugin.getSessionReplayNetworkState !== 'function'
  ) {
    return false
  }
  if (typeof plugin.isReplayNetworkCaptureSupported === 'function') {
    try {
      return plugin.isReplayNetworkCaptureSupported() === true
    } catch {
      return false
    }
  }
  return true
}

const isCaptureSupported = (): boolean => !installFailed && !isWeb() && !isMacOS() && hasNetworkCaptureBridge()

const hasMaskCallback = (client: ReplayNetworkClient): boolean =>
  typeof client.getReplayConfig()?.maskCapturedNetworkRequest === 'function'

const newestLiveClient = (
  project: string,
  matches: (client: ReplayNetworkClient) => boolean = () => true
): ReplayNetworkClient | undefined =>
  [...liveClients].reverse().find((client) => client.project === project && matches(client))

const findNextDriver = (project: string, nativeOwner?: ReplayNetworkClient): ReplayNetworkClient | undefined =>
  newestLiveClient(project, (client) => client === nativeOwner && client.wantsReplay()) ??
  newestLiveClient(project, (client) => client.wantsReplay() && !client.isOptedOut()) ??
  newestLiveClient(project, (client) => client.wantsReplay())

const findMaskClient = (driver: ReplayNetworkClient): ReplayNetworkClient | undefined =>
  hasMaskCallback(driver) ? driver : newestLiveClient(driver.project, hasMaskCallback)

const getEffectiveConfig = ({ driver, maskClient }: SharedCapture): NetworkCaptureConfig | undefined => {
  const config = driver?.getReplayConfig()
  return !maskClient || maskClient === driver
    ? config
    : {
        ...config,
        maskCapturedNetworkRequest: maskClient.getReplayConfig()?.maskCapturedNetworkRequest,
        isMaskOfOtherClient: true,
      }
}

/** Call after every change to the live clients, too: it finds the mask callback again. */
const setDriver = (shared: SharedCapture, driver: ReplayNetworkClient | undefined): void => {
  const maskClient = driver && findMaskClient(driver)
  if (driver === shared.driver && maskClient === shared.maskClient) {
    return
  }
  shared.driver = driver
  shared.maskClient = maskClient
  shared.controller.onSettingsChange()
}

const hasUnansweredStop = (project: string): boolean => [...unansweredStops].some((stop) => stop.project === project)

/** A start lifts the stops that any client made before it, never one made while it was already running. */
const liftEarlierStops = (
  client: ReplayNetworkClient,
  startOrder: number,
  controller?: PostHogReplayNetworkCapture
): void => {
  if (client.isOptedOut()) {
    return
  }
  unansweredStops.forEach((stop) => {
    if (stop.project === client.project && stop.order < startOrder) {
      unansweredStops.delete(stop)
    }
  })
  if (!hasUnansweredStop(client.project)) {
    controller?.onExplicitStart()
  }
}

/** For a client that starts the native recording. */
const takeOver = (shared: SharedCapture, client: ReplayNetworkClient, startOrder: number): void => {
  liftEarlierStops(client, startOrder, shared.controller)
  setDriver(shared, client)
}

const applyNativeState = ({ project, controller }: SharedCapture, state: PostHogSessionReplayNetworkState): void =>
  controller.applyNativeState(state, hasUnansweredStop(project))

const removeCapture = (): void => {
  const removed = capture
  capture = undefined
  try {
    removed?.unsubscribe?.()
    removed?.controller.onShutdown()
  } catch {
    // The app locked a global after it was patched. The patch that stays only passes requests on.
  }
}

const installCapture = (client: ReplayNetworkClient, startOrder?: number): void => {
  const { project, host } = client
  const driver = startOrder !== undefined || client.wantsReplay() ? client : findNextDriver(project)
  const shared: SharedCapture = {
    project,
    driver,
    maskClient: driver && findMaskClient(driver),
    stateEvents: 0,
    controller: new PostHogReplayNetworkCapture({
      getHost: () => host,
      getSnapshotEndpoint: () => shared.driver?.getSnapshotEndpoint() ?? '/s/',
      getSessionId: () => {
        const sessionId = nativeSessionId ?? shared.driver?.getPersistedSessionId() ?? ''
        return endedSessions.has(sessionId) ? undefined : sessionId
      },
      isOptedOut: () => shared.driver?.isOptedOut() ?? false,
      isDisabled: () => shared.driver === undefined,
      isShutDown: () => capture !== shared,
      getConfig: () => getEffectiveConfig(shared),
      emitNetworkEvent: async (item, timestampMs, meta) => {
        await OptionalReactNativePlugin?.captureNetworkEvent?.(item, timestampMs, meta)
      },
      nativeCallTimeoutMs: NATIVE_CALL_TIMEOUT_MS,
      logWarning: (message) => shared.driver?.logWarning(message),
    }),
  }
  // Not the cache once a /config has loaded: a /flags response can rewrite that, and must not set these flags.
  const loaded = loadedRemoteConfigs.get(project)
  const cached = client.getCachedRemoteConfig()
  if (loaded) {
    shared.controller.applyRemoteConfig(loaded.config)
  } else if (cached) {
    shared.controller.applyCachedRemoteConfig(cached)
  }
  shared.controller.setRecordingOff(recordingOffProjects.has(project))
  if (startOrder !== undefined) {
    liftEarlierStops(client, startOrder)
  }
  if (hasUnansweredStop(project)) {
    shared.controller.onExplicitStop()
  }
  capture = shared
  try {
    shared.unsubscribe = OptionalReactNativePlugin?.addSessionReplayNetworkStateListener?.((state) => {
      shared.stateEvents += 1
      applyNativeState(shared, state)
    })
    shared.controller.install()
  } catch (e) {
    installFailed = true
    removeCapture()
    try {
      // Not logWarning(): that prints only in debug mode, which can't be on yet while the client is being constructed.
      console.warn(
        `[PostHog] Session replay network capture failed to start, so JavaScript requests are not recorded: ${e}`
      )
    } catch {
      // A throwing console must not stop setup from finishing.
    }
  }
}

/** The capture of the client's project, until the client shuts down. */
export const getReplayNetworkCapture = (client: ReplayNetworkClient): PostHogReplayNetworkCapture | undefined =>
  capture?.project === client.project && liveClients.has(client) ? capture.controller : undefined

const MASK_CALLBACK_NOT_APPLIED =
  "Native network recording could not be turned off, so maskCapturedNetworkRequest doesn't apply to the requests that it records. " +
  'Upgrade @posthog/react-native-plugin and rebuild your app. If app code sets up PostHogSDK.shared on iOS, ' +
  "set sessionReplayConfig.captureNetworkTelemetry = false in the app's PostHogConfig."
// From setup() on iOS.
const NETWORK_OPTIONS_NOT_APPLIED =
  "Session replay network capture options (captureNetworkHeaders, captureNetworkBodies, maskCapturedNetworkRequest) don't apply, because app code set up PostHogSDK.shared on iOS. " +
  "Headers and bodies aren't captured, and maskCapturedNetworkRequest doesn't see the requests that native network recording captures. " +
  "To turn native network recording off, set sessionReplayConfig.captureNetworkTelemetry = false in the app's PostHogConfig."
// Native can run a project that JS doesn't know, and the client with the callback can be gone.
const NOTHING_RECORDS_NETWORK =
  'Native network recording is off, because it would bypass the maskCapturedNetworkRequest callback of a PostHog client in this app. ' +
  'It stays off after that client shuts down, so session replay records no network requests now. ' +
  'To record them, shut down any PostHog clients of other projects, then create a new client of the recorded project with session replay on ' +
  'and maskCapturedNetworkRequest, captureNetworkHeaders or captureNetworkBodies set.'

/** Not logWarning(): that prints only in debug mode. */
const warn = (message: string): void => {
  try {
    console.warn(`[PostHog] ${message}`)
  } catch {
    // A throwing console must not reach the app.
  }
}

const warnNotApplied = (client: ReplayNetworkClient, message: string): void => {
  if (!toldNotApplied.has(client)) {
    toldNotApplied.add(client)
    warn(message)
  }
}

/** A start of replay can need this later, when native was set up for something else. */
const warnIfRequestsMissing = (startingClient?: ReplayNetworkClient): void => {
  if (missingRequests !== 'unreported' || capture?.driver) {
    return
  }
  const clients = [...liveClients].filter((client) => client.project === nativeProject)
  // Without a live client native can still record.
  if (
    clients.length === 0 ||
    clients.some((client) => client === startingClient || client.wantsReplay()) ||
    capture?.controller.getMirrorSnapshot().replayActive
  ) {
    missingRequests = 'reported'
    warn(NOTHING_RECORDS_NETWORK)
  }
}

/** For a new client whose mask callback has to see the requests that native records, for whichever project it runs. */
const replaceNativeNetworkRecording = async (
  client: ReplayNetworkClient,
  nativeOwner: ReplayNetworkClient | undefined
): Promise<void> => {
  const { project } = client
  const setup = nativeSetups
  let isOff = false
  try {
    // Older plugins lack the method.
    isOff = (await OptionalReactNativePlugin?.turnOffNetworkRecording?.()) === true
  } catch {
    // Handled like a refusal.
  }
  if (setup !== nativeSetups) {
    return
  }
  if (!isOff) {
    // A plugin without the JS bridge is warned about already, and a client with replay on turns this off in its setup().
    if (nativeRecordsNetwork && liveClients.has(client) && (hasNetworkCaptureBridge() || !client.wantsReplay())) {
      warnNotApplied(client, MASK_CALLBACK_NOT_APPLIED)
    }
    return
  }
  const wasOn = nativeRecordsNetwork
  nativeRecordsNetwork = false
  // Not always the new client: the settings stay those of the one that records. None while native runs another project,
  // because it refuses the records of this one.
  const installer =
    capture || nativeProject !== project
      ? undefined
      : (findNextDriver(project, nativeOwner) ?? newestLiveClient(project))
  if (installer && !isCaptureSupported()) {
    return
  }
  if (wasOn) {
    missingRequests = 'unreported'
  }
  if (installer) {
    installCapture(installer)
    await syncReplayNetworkState(installer)
  }
  warnIfRequestsMissing()
}

/** Call once when the client starts, after its replay options are known. */
export const joinReplayNetworkCapture = (
  client: ReplayNetworkClient,
  nativeOwner: ReplayNetworkClient | undefined
): void => {
  liveClients.add(client)
  if (nativeRecordsNetwork !== false && hasMaskCallback(client)) {
    void replaceNativeNetworkRecording(client, nativeOwner)
  }
  if (capture) {
    if (capture.project === client.project) {
      setDriver(capture, capture.driver ?? (client.wantsReplay() ? client : undefined))
    }
    return
  }
  // Next to native network recording every request would be recorded twice. The client's own setup() turns it off.
  // While native runs for another project, records would go into the recording of that one.
  if (
    (!nativeOwner || nativeOwner === client || missingRequests) &&
    (nativeProject === undefined || nativeProject === client.project) &&
    !nativeRecordsNetwork &&
    hasJsNetworkCaptureOptions(client.getReplayConfig()) &&
    isCaptureSupported()
  ) {
    installCapture(client)
  }
}

/** `patchFetch` makes the client the one that adds the headers, and returns the function that undoes that. */
export const addTracingHeaders = (client: ReplayNetworkClient, patchFetch: () => () => void): void => {
  tracingClients.set(client, { patchFetch, restore: patchFetch() })
}

const restoreTracing = (): void =>
  tracingRestores.forEach((restore) => {
    try {
      restore()
    } catch {
      // The app locked fetch after it was patched. The patch that stays only passes requests on.
    }
  })

/**
 * Call first when the client shuts down. If its settings applied, another live client of the project takes over. If its
 * tracing headers were the active ones, the newest live client of any project that has them adds its own. Both happen
 * here because either fetch patch can cover the other, and only the outer one can go.
 */
export const leaveReplayNetworkCapture = (
  client: ReplayNetworkClient,
  nativeOwner: ReplayNetworkClient | undefined
): void => {
  const leavingTracer = tracingClients.get(client)
  const wasActiveTracer = leavingTracer !== undefined && [...tracingClients.keys()].pop() === client
  tracingClients.delete(client)
  const nextTracer = wasActiveTracer ? [...tracingClients.values()].pop() : undefined
  for (const tracer of [leavingTracer, nextTracer]) {
    if (tracer) {
      tracingRestores.add(tracer.restore)
    }
  }
  restoreTracing()
  if (liveClients.delete(client) && capture?.project === client.project) {
    if (!newestLiveClient(client.project)) {
      removeCapture()
    } else {
      setDriver(capture, capture.driver === client ? findNextDriver(client.project, nativeOwner) : capture.driver)
    }
  }
  restoreTracing()
  if (!capture) {
    tracingRestores.clear()
  }
  if (nextTracer) {
    try {
      nextTracer.restore = nextTracer.patchFetch()
    } catch {
      // The app locked fetch, so no client can add its headers anymore.
    }
  }
}

interface NativeNetworkSettings {
  captureNetworkTelemetry: boolean
  /** Off for a reason that also applies to another project's native: the app's own option or a mask callback. */
  networkCaptureOffLocally: boolean
}

/**
 * Call right before native setup(), once the client owns native, with a `startOrder` if that starts recording. Returns
 * the settings to send: native must not record next to JS capture, or requests that a live client's mask callback has
 * to see. Pass what setup() resolves to `onAnswer`.
 */
export const onNativeSetup = (
  client: ReplayNetworkClient,
  {
    startOrder,
    captureNetworkTelemetry,
    networkCaptureOffLocally,
  }: NativeNetworkSettings & { startOrder: number | undefined }
): { settings: NativeNetworkSettings; onAnswer: (result: unknown) => void } => {
  if (capture && capture.project !== client.project) {
    removeCapture()
  }
  nativeProject = client.project
  const setup = ++nativeSetups
  const hasMaskClient = newestLiveClient(client.project, hasMaskCallback) !== undefined
  if (!capture) {
    if ((hasMaskClient || hasJsNetworkCaptureOptions(client.getReplayConfig())) && isCaptureSupported()) {
      installCapture(client, startOrder)
    }
  } else if (startOrder !== undefined) {
    takeOver(capture, client, startOrder)
  }
  const hasAnyMaskClient = [...liveClients].some(hasMaskCallback)
  const isOn = captureNetworkTelemetry && !capture && !hasAnyMaskClient
  const isOnlyOffForOtherProject = captureNetworkTelemetry && !capture && hasAnyMaskClient && !hasMaskClient
  // Until native answers it can still record as before.
  nativeRecordsNetwork = isOn || nativeRecordsNetwork
  return {
    settings: {
      captureNetworkTelemetry: isOn,
      networkCaptureOffLocally: networkCaptureOffLocally || hasAnyMaskClient,
    },
    onAnswer: (result) => {
      const { networkCaptureApplied, projectMismatch, recordsNetwork } = (result ??
        {}) as PostHogReactNativePluginSetupResult
      const isAppOwned = networkCaptureApplied === false
      if (isAppOwned && hasJsNetworkCaptureOptions(client.getReplayConfig())) {
        warnNotApplied(client, NETWORK_OPTIONS_NOT_APPLIED)
      }
      if (setup !== nativeSetups) {
        return
      }
      const wasOn = nativeRecordsNetwork
      if (!isAppOwned && projectMismatch !== true) {
        nativeRecordsNetwork = isOn && wasOn
        missingRequests = isOnlyOffForOtherProject ? (missingRequests ?? 'unreported') : undefined
        warnIfRequestsMissing()
        return
      }
      // Native refuses its records.
      removeCapture()
      missingRequests = undefined
      const maskClients = [...liveClients].filter(hasMaskCallback)
      if (isAppOwned) {
        // JS can't read the app's setting.
        nativeRecordsNetwork = true
        maskClients.forEach((maskClient) => warnNotApplied(maskClient, MASK_CALLBACK_NOT_APPLIED))
        return
      }
      nativeProject = ''
      nativeRecordsNetwork = recordsNetwork !== false
      if (wasOn && !nativeRecordsNetwork && maskClients.length > 0) {
        missingRequests = 'unreported'
        warnIfRequestsMissing()
      }
    },
  }
}

/** Take a number when a start begins, before it waits for anything, and pass it on with that start. */
export const nextReplayStart = (): number => ++replayCommands

/** Call when the app calls startSessionRecording() with consent. */
export const onAppStart = (client: ReplayNetworkClient, startOrder: number): void => {
  if (liveClients.has(client)) {
    liftEarlierStops(client, startOrder, getReplayNetworkCapture(client))
  }
}

/** Call when the app calls stopSessionRecording(). Pass the result to endStopHold() once native has answered. */
export const onAppStop = (client: ReplayNetworkClient): ReplayStop | undefined => {
  if (client.isOptedOut()) {
    return undefined
  }
  const stop: ReplayStop = { project: client.project, order: ++replayCommands }
  unansweredStops.add(stop)
  if (capture?.project === client.project) {
    capture.controller.onExplicitStop()
  }
  return stop
}

/** Read the native state afterwards: capture stays stopped until it gets one. */
export const endStopHold = (stop: ReplayStop): void => {
  unansweredStops.delete(stop)
}

/** Call when a stop failed and the native state could not be read either. */
export const onStopFailed = ({ project }: ReplayStop): void => {
  if (capture?.project === project && !hasUnansweredStop(project)) {
    capture.controller.reconcileAfterFailedStop()
  }
}

/** Call right before native startRecording(). */
export const onNativeStartRecording = (client: ReplayNetworkClient, startOrder: number): void => {
  if (capture?.project === client.project && liveClients.has(client)) {
    takeOver(capture, client, startOrder)
  }
  warnIfRequestsMissing(client)
}

/** Call with every session that JS gives native, in the same order, and without one for endSession(). */
export const onNativeSession = (sessionId: string = ''): void => {
  nativeSessionId = sessionId
}

/**
 * Call when a client that can move native to another session has dropped its own, with the id from before. Native stays
 * where it is until the next onNativeSession().
 */
export const onSessionEnded = (client: ReplayNetworkClient, previousSessionId: string | undefined): void => {
  const sessionId = client.getPersistedSessionId()
  if (sessionId && sessionId === previousSessionId) {
    return
  }
  const nativeSession = nativeProject === client.project ? nativeSessionId : undefined
  // A listener can have started the next session already, and moved native to it.
  ;['', previousSessionId, nativeSession]
    .filter((ended) => ended !== sessionId)
    .forEach((ended) => endedSessions.add(ended))
}

/** Take a number before each `/config` request, so that a slow older response cannot replace a newer one. */
export const nextRemoteConfigRequest = (): number => ++remoteConfigRequests

/** Only for a `/config` that was loaded just now, not for a cached one. */
export const applyLoadedRemoteConfig = (client: ReplayNetworkClient, config: unknown, request: number): void => {
  if (!liveClients.has(client) || request < (loadedRemoteConfigs.get(client.project)?.request ?? 0)) {
    return
  }
  loadedRemoteConfigs.set(client.project, { config, request })
  getReplayNetworkCapture(client)?.applyRemoteConfig(config)
}

/** Call with the project's recording switch each time the SDK stored it from a `/config` or `/flags` response. */
export const applyRecordingSwitch = (client: ReplayNetworkClient, recordingOff: boolean): void => {
  if (!liveClients.has(client) || recordingOffProjects.has(client.project) === recordingOff) {
    return
  }
  if (recordingOff) {
    recordingOffProjects.add(client.project)
  } else {
    recordingOffProjects.delete(client.project)
  }
  getReplayNetworkCapture(client)?.setRecordingOff(recordingOff)
}

/**
 * Reads the state from native. Works for a client that has shut down, because a command it sent before can settle later.
 */
export const syncReplayNetworkState = async (client: ReplayNetworkClient): Promise<boolean> => {
  const shared = capture
  const plugin = OptionalReactNativePlugin
  if (shared?.project !== client.project || typeof plugin?.getSessionReplayNetworkState !== 'function') {
    return false
  }
  try {
    for (let read = 0; read < MAX_NATIVE_STATE_READS; read++) {
      const eventsBefore = shared.stateEvents
      const state = await raceWithTimeout(plugin.getSessionReplayNetworkState(), NATIVE_CALL_TIMEOUT_MS, () => {
        client.logWarning(
          `Native PostHog getSessionReplayNetworkState timed out after ${NATIVE_CALL_TIMEOUT_MS}ms; continuing.`
        )
      })
      if (!state || capture !== shared) {
        return false
      }
      // A state pushed while this one was on its way may be newer, and native does not push it again.
      if (shared.stateEvents === eventsBefore) {
        applyNativeState(shared, state)
        return true
      }
    }
    return true
  } catch {
    // Ignore bridge errors while syncing replay network state.
    return false
  }
}
