import type {
  PostHogCapturedNetworkEventMeta,
  PostHogSessionReplayNetworkMirrorState,
  PostHogSessionReplayNetworkState,
} from '@posthog/react-native-plugin'
import type { PostHogCapturedNetworkRequest, PostHogSessionReplayConfig } from '../types'
import {
  BODY_TOO_LARGE_MARKER,
  CapturedBodyPayload,
  CleanedUrlInfo,
  MAX_NETWORK_BODY_BYTES,
  cleanRecordedUrl,
  finalizeCapturedBody,
  isExcludedBodyContentType,
  isHostOnDenyList,
  isOwnIngestionRequest,
  isUndecodedContentEncoding,
  isWebSocketUpgrade,
  parseContentLength,
  parseRemoteNetworkCaptureConfig,
  redactHeaders,
  scrubBodyText,
  utf8ByteLength,
} from './network-payload-cleaner'

const FETCH_PATCH_MARKER = '__posthog_rn_replay_network_fetch_patched__'
const XHR_PATCH_MARKER = '__posthog_rn_replay_network_xhr_patched__'

export const MAX_PENDING_NETWORK_RECORDS = 32
export const MAX_PENDING_NETWORK_BODY_BYTES = 16_000_000

type FetchFn = typeof fetch
type PatchedFetch = FetchFn & { [FETCH_PATCH_MARKER]?: { controller: PostHogReplayNetworkCapture } }

interface StartSnapshot {
  mirrorState: PostHogSessionReplayNetworkMirrorState
  replayActivationGeneration: number | null
  stopGeneration: number | null
  lifecycleGeneration: number | null
  localStopEpoch: number
  localLifecycleGeneration: number
  sessionId: string
  captureHeadersAtStart: boolean
  captureBodiesAtStart: boolean
}

interface PendingNetworkRecord {
  start: StartSnapshot
  urlInfo: CleanedUrlInfo
  method: string
  statusCode?: number
  timestamp: number
  duration?: number
  transferSize?: number
  rawRequestHeaders?: Record<string, string>
  rawResponseHeaders?: Record<string, string>
  requestBody?: CapturedBodyPayload
  responseBody?: CapturedBodyPayload
  copiedBodyBytes: number
  enqueuedClearEpoch: number
}

interface XhrTrackState {
  method: string
  rawUrl: string
  requestHeaders: Record<string, string>
  urlInfo?: CleanedUrlInfo
  start?: StartSnapshot
  startTime?: number
  requestBody?: CapturedBodyPayload
  requestBodySize?: number
  skip?: boolean
  abortedOrErrored?: boolean
  completed?: boolean
  claimedSyncFetch?: boolean
}

export interface NetworkCaptureHost {
  getHost: () => string
  getSnapshotEndpoint: () => string
  /** Passive read of the current session ID; must not touch session activity or rotate the session. */
  getSessionId: () => string
  isOptedOut: () => boolean
  isDisabled: () => boolean
  isShutDown: () => boolean
  getConfig: () => PostHogSessionReplayConfig | undefined
  emitNetworkEvent: (item: Record<string, unknown>, timestampMs: number, meta: PostHogCapturedNetworkEventMeta) => void
  logWarning: (message: string) => void
}

const isBodylessResponseStatus = (status: number): boolean =>
  (status >= 100 && status < 200) || status === 204 || status === 304

const normalizeHeaderMap = (headersInit: unknown): Record<string, string> => {
  const result: Record<string, string> = {}
  if (!headersInit) {
    return result
  }

  const append = (rawName: string, rawValue: string): void => {
    const name = rawName.toLowerCase()
    if (!name) {
      return
    }
    const existing = result[name]
    result[name] = existing !== undefined ? `${existing}, ${rawValue}` : rawValue
  }

  if (typeof Headers !== 'undefined' && headersInit instanceof Headers) {
    headersInit.forEach((value: string, key: string) => append(key, value))
    return result
  }
  if (typeof (headersInit as { forEach?: unknown }).forEach === 'function' && !Array.isArray(headersInit)) {
    ;(headersInit as { forEach: (cb: (value: string, key: string) => void) => void }).forEach((value, key) =>
      append(String(key), String(value))
    )
    return result
  }
  if (Array.isArray(headersInit)) {
    for (const pair of headersInit) {
      if (Array.isArray(pair) && pair.length >= 2) {
        append(String(pair[0]), String(pair[1]))
      }
    }
    return result
  }
  if (typeof headersInit === 'object') {
    for (const [key, value] of Object.entries(headersInit as Record<string, unknown>)) {
      if (value === undefined || value === null) {
        continue
      }
      if (Array.isArray(value)) {
        append(key, value.map(String).join(', '))
      } else {
        append(key, String(value))
      }
    }
  }
  return result
}

const parseRawResponseHeaders = (rawHeaders: string | null | undefined): Record<string, string> => {
  const result: Record<string, string> = {}
  if (!rawHeaders) {
    return result
  }
  const lines = rawHeaders.split(/\r?\n/)
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon <= 0) {
      continue
    }
    const name = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (!name) {
      continue
    }
    const existing = result[name]
    result[name] = existing !== undefined ? `${existing}, ${value}` : value
  }
  return result
}

const measureRequestBodyBytes = (body: unknown): number | undefined => {
  if (body === null || body === undefined) {
    return 0
  }
  if (typeof body === 'string') {
    if (body.length > MAX_NETWORK_BODY_BYTES) {
      return undefined
    }
    return utf8ByteLength(body)
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    const serialized = body.toString()
    if (serialized.length > MAX_NETWORK_BODY_BYTES) {
      return undefined
    }
    return utf8ByteLength(serialized)
  }
  if (body instanceof ArrayBuffer) {
    return body.byteLength
  }
  if (ArrayBuffer.isView(body)) {
    return body.byteLength
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return body.size
  }
  return undefined
}

const classifyCapturedTextBody = (text: string): { payload: CapturedBodyPayload; byteLength?: number } | undefined => {
  if (text.length === 0) {
    return undefined
  }
  // Every UTF-16 code unit encodes to at least 1 UTF-8 byte, so `text.length > MAX_NETWORK_BODY_BYTES`
  // guarantees the UTF-8 byte length also exceeds the cap without allocating via TextEncoder.
  if (text.length > MAX_NETWORK_BODY_BYTES) {
    return { payload: { kind: 'too-large', byteLength: 0 } }
  }
  const byteLength = utf8ByteLength(text)
  if (byteLength === 0) {
    return undefined
  }
  if (byteLength > MAX_NETWORK_BODY_BYTES) {
    return { payload: { kind: 'too-large', byteLength: 0 }, byteLength }
  }
  return { payload: { kind: 'text', value: text, byteLength }, byteLength }
}

const isOneShotOrBinaryRequestBody = (body: unknown): boolean => {
  if (body === null || body === undefined) {
    return false
  }
  if (typeof body === 'string') {
    return false
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return false
  }
  // FormData, Blob, ArrayBuffer, TypedArray, DataView, ReadableStream, or RN file upload objects ({ uri }).
  return true
}

const captureRequestBody = (
  body: unknown,
  method: string,
  headers: Record<string, string>,
  hostname: string
): CapturedBodyPayload | undefined => {
  // Step 1: Absent, bodyless, or excluded without copying.
  if (body === null || body === undefined) {
    return undefined
  }
  if ((method === 'GET' || method === 'HEAD') && body === '') {
    return undefined
  }
  const declaredLength = parseContentLength(headers)
  if (declaredLength === 0) {
    return undefined
  }
  if (isExcludedBodyContentType(headers['content-type'], false)) {
    return undefined
  }
  if (isOneShotOrBinaryRequestBody(body)) {
    return undefined
  }
  if (isUndecodedContentEncoding(headers)) {
    return undefined
  }

  const text = typeof body === 'string' ? body : (body as URLSearchParams).toString()
  if (text.length === 0) {
    return undefined
  }

  // Step 2: Host deny list.
  if (isHostOnDenyList(hostname)) {
    return { kind: 'marker', value: `${hostname} is in deny list`, byteLength: 0 }
  }

  // Step 3: Declared Content-Length > 1,000,000 bytes.
  if (declaredLength !== undefined && declaredLength > MAX_NETWORK_BODY_BYTES) {
    return { kind: 'too-large', byteLength: 0 }
  }

  // Step 4: UTF-8 byte length check.
  return classifyCapturedTextBody(text)?.payload
}

const evaluateResponseBodyPreCheck = (
  method: string,
  status: number | undefined,
  headers: Record<string, string>,
  hostname: string
): { action: 'omit' } | { action: 'marker'; payload: CapturedBodyPayload } | { action: 'copy' } => {
  // Step 1: Absent, bodyless, or excluded without copying.
  if (status === undefined || method === 'HEAD' || isBodylessResponseStatus(status)) {
    return { action: 'omit' }
  }
  const declaredLength = parseContentLength(headers)
  if (declaredLength === 0) {
    return { action: 'omit' }
  }
  if (isExcludedBodyContentType(headers['content-type'], true)) {
    return { action: 'omit' }
  }

  // Step 2: Host deny list.
  if (isHostOnDenyList(hostname)) {
    return { action: 'marker', payload: { kind: 'marker', value: `${hostname} is in deny list`, byteLength: 0 } }
  }

  // Step 3: Declared Content-Length > 1,000,000 bytes.
  if (declaredLength !== undefined && declaredLength > MAX_NETWORK_BODY_BYTES) {
    return { action: 'marker', payload: { kind: 'too-large', byteLength: 0 } }
  }

  return { action: 'copy' }
}

const concatUint8Arrays = (chunks: Uint8Array[], totalBytes: number): Uint8Array => {
  if (chunks.length === 1) {
    return chunks[0]
  }
  const merged = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

/**
 * Manages React Native JS network capture (`XMLHttpRequest` + `fetch`), the synchronous 3-state
 * replay mirror, and the off-path macrotask bounded post-copy queue.
 */
export class PostHogReplayNetworkCapture {
  private readonly _host: NetworkCaptureHost
  private _installed = false

  // Synchronous 3-state replay mirror pushed from native (and kept fresh by JS lifecycle hooks).
  private _mirrorState: PostHogSessionReplayNetworkMirrorState = 'unknown'
  private _replayActive = false
  private _explicitlyStopped = false
  private _replayActivationGeneration: number | null = null
  private _stopGeneration: number | null = null
  private _lifecycleGeneration: number | null = null
  private _remoteNetworkTimingEnabled = false
  private _remoteRecordHeaders = false
  private _remoteRecordBody = false
  private _hasRemoteConfig = false

  // Local monotonic epochs guard against bridge races when JS stops/resets/opts out synchronously.
  private _localStopEpoch = 0
  private _localLifecycleGeneration = 0
  private _pendingLocalStopMinStopGen: number | null = null

  // Bounded off-path macrotask post-copy queue (<= 32 records, <= 16,000,000 copied bytes).
  private _waitingRecords: PendingNetworkRecord[] = []
  private _waitingBytes = 0
  private _inFlightRecords = 0
  private _inFlightBytes = 0
  private _clearEpoch = 0
  private _drainTimer: ReturnType<typeof setTimeout> | undefined
  private _hasLoggedMaskFailure = false

  // Active fetch call stack used to detect synchronous XHR spawning by `whatwg-fetch`,
  // plus in-flight fetch entries used to deduplicate async pre-wrapped `fetch` calls that spawn XHR later.
  private _activeFetchFrames: Array<{ spawnedXhr: boolean }> = []
  private _inFlightFetches: Array<{ method: string; cleanUrl: string; claimedByXhr: boolean }> = []
  private _bypassDepth = 0
  private _xhrStates = new WeakMap<XMLHttpRequest, XhrTrackState>()

  // Original & wrapped globals for clean, non-clobbering uninstall on _shutdown().
  private _originalFetch: FetchFn | undefined
  private _wrappedFetch: PatchedFetch | undefined
  private _originalXhrOpen: typeof XMLHttpRequest.prototype.open | undefined
  private _originalXhrSetRequestHeader: typeof XMLHttpRequest.prototype.setRequestHeader | undefined
  private _originalXhrSend: typeof XMLHttpRequest.prototype.send | undefined
  private _wrappedXhrOpen: typeof XMLHttpRequest.prototype.open | undefined
  private _wrappedXhrSetRequestHeader: typeof XMLHttpRequest.prototype.setRequestHeader | undefined
  private _wrappedXhrSend: typeof XMLHttpRequest.prototype.send | undefined
  private _patchedXhrProto: (typeof XMLHttpRequest.prototype & { [XHR_PATCH_MARKER]?: boolean }) | undefined

  constructor(host: NetworkCaptureHost) {
    this._host = host
  }

  public install(): void {
    if (this._installed) {
      return
    }
    this._installed = true
    this._installXhrPatch()
    this._installFetchPatch()
  }

  public uninstall(): void {
    if (!this._installed) {
      return
    }
    this._installed = false
    this._inFlightFetches = []
    this._clearPendingQueue()
    this._uninstallFetchPatch()
    this._uninstallXhrPatch()
  }

  /**
   * Executes `fn` while suppressing network capture for synchronous `fetch` / `XMLHttpRequest`
   * invocations triggered by the PostHog SDK itself (such as `/array/<token>/config` on assets hosts).
   */
  public runWithoutCapture<T>(fn: () => T): T {
    this._bypassDepth += 1
    try {
      return fn()
    } finally {
      this._bypassDepth -= 1
    }
  }

  public applyNativeState(state: PostHogSessionReplayNetworkState): void {
    const pendingMin = this._pendingLocalStopMinStopGen
    if (pendingMin !== null) {
      const lifecycleAdvanced =
        this._lifecycleGeneration !== null && state.lifecycleGeneration > this._lifecycleGeneration
      if (state.stopGeneration >= pendingMin || lifecycleAdvanced) {
        // Native has observed our synchronous JS stop or moved to a newer setup/lifecycle; lift the local guard.
        this._pendingLocalStopMinStopGen = null
      } else {
        // Stale native push from before our synchronous stopSessionRecording(): keep stopped state
        // locally, while still picking up updated remote flags.
        this._remoteNetworkTimingEnabled = state.remoteNetworkTimingEnabled === true
        this._remoteRecordHeaders = state.remoteRecordHeaders === true
        this._remoteRecordBody = state.remoteRecordBody === true
        this._hasRemoteConfig = true
        return
      }
    }

    const wasActive = this._replayActive
    const prevStopGen = this._stopGeneration
    const prevLifecycleGen = this._lifecycleGeneration

    this._replayActive = state.replayActive === true
    this._explicitlyStopped = state.explicitlyStopped === true
    this._replayActivationGeneration = state.replayActivationGeneration
    this._stopGeneration = state.stopGeneration
    this._lifecycleGeneration = state.lifecycleGeneration
    this._remoteNetworkTimingEnabled = state.remoteNetworkTimingEnabled === true
    this._remoteRecordHeaders = state.remoteRecordHeaders === true
    this._remoteRecordBody = state.remoteRecordBody === true
    this._hasRemoteConfig = true
    this._mirrorState = this._replayActive ? 'active' : 'known-inactive'

    const stoppedOrInvalidated =
      (wasActive && !this._replayActive) ||
      this._explicitlyStopped ||
      (prevStopGen !== null && state.stopGeneration > prevStopGen) ||
      (prevLifecycleGen !== null && state.lifecycleGeneration !== prevLifecycleGen)
    if (stoppedOrInvalidated) {
      this._clearPendingQueue()
    }
  }

  /**
   * Updates remote timing/header/body flags strictly from a `/config` response (or cached `/config`),
   * never from `/flags`.
   */
  public applyRemoteConfig(remoteConfig: unknown): void {
    const parsed = parseRemoteNetworkCaptureConfig(remoteConfig)
    this._remoteNetworkTimingEnabled = parsed.remoteNetworkTimingEnabled
    this._remoteRecordHeaders = parsed.remoteRecordHeaders
    this._remoteRecordBody = parsed.remoteRecordBody
    this._hasRemoteConfig = true

    if (
      typeof remoteConfig === 'object' &&
      remoteConfig !== null &&
      (remoteConfig as Record<string, unknown>)['sessionRecording'] === false
    ) {
      this.onRemoteSessionRecordingDisabled()
    }
  }

  public onRemoteSessionRecordingDisabled(): void {
    const wasActive = this._replayActive
    if (wasActive || this._mirrorState !== 'unknown') {
      this._replayActive = false
      this._mirrorState = 'known-inactive'
      this._localStopEpoch += 1
      this._clearPendingQueue()
    }
  }

  /** Synchronous mirror update when the app calls `stopSessionRecording()`. */
  public onExplicitStop(optedOut: boolean): void {
    if (optedOut) {
      return
    }
    this._replayActive = false
    this._explicitlyStopped = true
    this._mirrorState = 'known-inactive'
    this._localStopEpoch += 1
    this._pendingLocalStopMinStopGen = (this._stopGeneration ?? 0) + 1
    this._clearPendingQueue()
  }

  /** Synchronous mirror update when the app calls `startSessionRecording()`. */
  public onExplicitStart(optedOut: boolean): void {
    if (optedOut) {
      return
    }
    this._explicitlyStopped = false
    this._pendingLocalStopMinStopGen = null
  }

  /** Clears the pending local-stop guard when a stop did not execute on native (e.g. before native setup). */
  public clearPendingLocalStop(): void {
    this._pendingLocalStopMinStopGen = null
  }

  public onReset(): void {
    this._localLifecycleGeneration += 1
    this._localStopEpoch += 1
    this._clearPendingQueue()
  }

  public onOptOut(): void {
    this._replayActive = false
    if (this._mirrorState === 'active') {
      this._mirrorState = 'known-inactive'
    }
    this._localLifecycleGeneration += 1
    this._localStopEpoch += 1
    this._clearPendingQueue()
  }

  public onOptIn(wasOptedOut: boolean): void {
    if (wasOptedOut) {
      this._localLifecycleGeneration += 1
    }
  }

  public onShutdown(): void {
    this._localLifecycleGeneration += 1
    this._localStopEpoch += 1
    this.uninstall()
  }

  public getMirrorSnapshot(): {
    mirrorState: PostHogSessionReplayNetworkMirrorState
    replayActive: boolean
    explicitlyStopped: boolean
    replayActivationGeneration: number | null
    stopGeneration: number | null
    lifecycleGeneration: number | null
    remoteNetworkTimingEnabled: boolean
    remoteRecordHeaders: boolean
    remoteRecordBody: boolean
  } {
    return {
      mirrorState: this._mirrorState,
      replayActive: this._replayActive,
      explicitlyStopped: this._explicitlyStopped,
      replayActivationGeneration: this._replayActivationGeneration,
      stopGeneration: this._stopGeneration,
      lifecycleGeneration: this._lifecycleGeneration,
      remoteNetworkTimingEnabled: this._remoteNetworkTimingEnabled,
      remoteRecordHeaders: this._remoteRecordHeaders,
      remoteRecordBody: this._remoteRecordBody,
    }
  }

  private _isLocalTimingEnabled(): boolean {
    return this._host.getConfig()?.captureNetworkTelemetry !== false
  }

  private _isLocalHeadersEnabled(): boolean {
    return this._host.getConfig()?.captureNetworkHeaders === true
  }

  private _isLocalBodiesEnabled(): boolean {
    return this._host.getConfig()?.captureNetworkBodies === true
  }

  private _captureStartSnapshot(): StartSnapshot | null {
    if (this._host.isShutDown() || this._host.isDisabled() || this._host.isOptedOut()) {
      return null
    }
    if (!this._isLocalTimingEnabled()) {
      return null
    }
    // When mirror is known-inactive and explicitly stopped, drop at start without copying.
    if (this._explicitlyStopped) {
      return null
    }

    const mirrorState = this._mirrorState
    // Only capture headers/bodies when mirror is confirmed active AND timing + respective flag are true.
    const canCapturePayloads = mirrorState === 'active' && this._remoteNetworkTimingEnabled
    const captureHeadersAtStart = canCapturePayloads && this._isLocalHeadersEnabled() && this._remoteRecordHeaders
    const captureBodiesAtStart = canCapturePayloads && this._isLocalBodiesEnabled() && this._remoteRecordBody

    return {
      mirrorState,
      replayActivationGeneration: mirrorState === 'unknown' ? null : this._replayActivationGeneration,
      stopGeneration: mirrorState === 'unknown' ? null : this._stopGeneration,
      lifecycleGeneration: mirrorState === 'unknown' ? null : this._lifecycleGeneration,
      localStopEpoch: this._localStopEpoch,
      localLifecycleGeneration: this._localLifecycleGeneration,
      sessionId: this._host.getSessionId(),
      captureHeadersAtStart,
      captureBodiesAtStart,
    }
  }

  private _shouldCaptureRequestUrl(rawUrl: string, headers: Record<string, string>): CleanedUrlInfo | null {
    const urlInfo = cleanRecordedUrl(rawUrl)
    if (!urlInfo) {
      return null
    }
    if (isWebSocketUpgrade(headers)) {
      return null
    }
    if (isOwnIngestionRequest(urlInfo, this._host.getHost(), this._host.getSnapshotEndpoint())) {
      return null
    }
    return urlInfo
  }

  private _isStartValidForProcessing(start: StartSnapshot): boolean {
    if (this._host.isShutDown() || this._host.isDisabled() || this._host.isOptedOut()) {
      return false
    }
    if (!this._isLocalTimingEnabled()) {
      return false
    }
    if (this._localLifecycleGeneration !== start.localLifecycleGeneration) {
      return false
    }
    if (this._localStopEpoch !== start.localStopEpoch) {
      return false
    }
    if (this._explicitlyStopped) {
      return false
    }

    if (this._mirrorState === 'unknown') {
      // Mirror is still unknown; if JS already loaded a /config that explicitly disabled timing, drop.
      if (this._hasRemoteConfig && !this._remoteNetworkTimingEnabled) {
        return false
      }
      // Never invoke maskCapturedNetworkRequest or forward when mirror state is still unknown.
      if (typeof this._host.getConfig()?.maskCapturedNetworkRequest === 'function') {
        return false
      }
      return true
    }

    // Mirror is populated: enforce continuous active replay, timing gate, and generation tokens.
    if (!this._replayActive || !this._remoteNetworkTimingEnabled) {
      return false
    }
    if (start.lifecycleGeneration !== null && this._lifecycleGeneration !== start.lifecycleGeneration) {
      return false
    }
    if (start.mirrorState === 'unknown') {
      if ((this._stopGeneration ?? 0) > 0) {
        return false
      }
    } else if (start.stopGeneration !== null && this._stopGeneration !== start.stopGeneration) {
      return false
    }
    if (
      start.mirrorState === 'active' &&
      start.replayActivationGeneration !== null &&
      this._replayActivationGeneration !== start.replayActivationGeneration
    ) {
      return false
    }
    return true
  }

  private _canStillCopyBody(start: StartSnapshot): boolean {
    if (!start.captureBodiesAtStart) {
      return false
    }
    if (!this._isStartValidForProcessing(start)) {
      return false
    }
    return this._isLocalBodiesEnabled() && this._remoteRecordBody
  }

  private _resolvedPayloadGates(start: StartSnapshot): { headers: boolean; bodies: boolean } {
    if (start.mirrorState !== 'active' || this._mirrorState !== 'active') {
      return { headers: false, bodies: false }
    }
    return {
      headers: start.captureHeadersAtStart && this._isLocalHeadersEnabled() && this._remoteRecordHeaders,
      bodies: start.captureBodiesAtStart && this._isLocalBodiesEnabled() && this._remoteRecordBody,
    }
  }

  // MARK: - Bounded off-path macrotask queue

  private _enqueueRecord(record: Omit<PendingNetworkRecord, 'enqueuedClearEpoch'>): void {
    if (!this._isStartValidForProcessing(record.start)) {
      return
    }
    const bytes = record.copiedBodyBytes
    if (this._inFlightRecords + this._waitingRecords.length + 1 > MAX_PENDING_NETWORK_RECORDS) {
      return
    }
    const usedBytes = this._inFlightBytes + this._waitingBytes
    if (bytes < 0 || usedBytes > MAX_PENDING_NETWORK_BODY_BYTES || bytes > MAX_PENDING_NETWORK_BODY_BYTES - usedBytes) {
      return
    }

    this._waitingRecords.push({
      ...record,
      enqueuedClearEpoch: this._clearEpoch,
    })
    this._waitingBytes += bytes

    if (this._drainTimer === undefined) {
      // Strictly schedule on a macrotask (setTimeout(..., 0)), never a microtask, so read/close/await-resume complete first.
      this._drainTimer = setTimeout(() => {
        this._drainTimer = undefined
        this._drainQueue()
      }, 0)
    }
  }

  private _clearPendingQueue(): void {
    this._clearEpoch += 1
    this._waitingRecords = []
    this._waitingBytes = 0
    if (this._drainTimer !== undefined) {
      clearTimeout(this._drainTimer)
      this._drainTimer = undefined
    }
  }

  private _drainQueue(): void {
    while (this._waitingRecords.length > 0) {
      const next = this._waitingRecords.shift()!
      this._waitingBytes -= next.copiedBodyBytes
      this._inFlightRecords = 1
      this._inFlightBytes = next.copiedBodyBytes
      try {
        this._processPendingRecord(next)
      } catch {
        // Drop the failing record so a per-record error never escapes into the host app or stalls the queue.
      } finally {
        this._inFlightRecords = 0
        this._inFlightBytes = 0
      }
    }
  }

  private _processPendingRecord(record: PendingNetworkRecord): void {
    if (record.enqueuedClearEpoch !== this._clearEpoch) {
      return
    }
    if (!this._isStartValidForProcessing(record.start)) {
      return
    }

    const preGates = this._resolvedPayloadGates(record.start)

    const requestHeaders = preGates.headers ? redactHeaders(record.rawRequestHeaders) : undefined
    const responseHeaders = preGates.headers ? redactHeaders(record.rawResponseHeaders) : undefined

    const finalizedReqBody = preGates.bodies ? finalizeCapturedBody(record.requestBody) : undefined
    const finalizedResBody = preGates.bodies ? finalizeCapturedBody(record.responseBody) : undefined

    const maskCallback = this._host.getConfig()?.maskCapturedNetworkRequest

    let requestBody = finalizedReqBody?.value
    let responseBody = finalizedResBody?.value

    if (typeof maskCallback !== 'function') {
      // Default body scrubber runs ONLY when maskCapturedNetworkRequest is not supplied,
      // and skips Step 2/3 placeholder markers (host deny list & size limit).
      if (finalizedReqBody && !finalizedReqBody.isMarker) {
        requestBody = scrubBodyText(finalizedReqBody.value, 'Request')
      }
      if (finalizedResBody && !finalizedResBody.isMarker) {
        responseBody = scrubBodyText(finalizedResBody.value, 'Response')
      }
    }

    let requestObj: PostHogCapturedNetworkRequest = {
      url: record.urlInfo.cleanUrl,
      method: record.method,
      ...(record.statusCode !== undefined ? { statusCode: record.statusCode } : {}),
      ...(requestHeaders !== undefined ? { requestHeaders } : {}),
      ...(responseHeaders !== undefined ? { responseHeaders } : {}),
      ...(requestBody !== undefined ? { requestBody } : {}),
      ...(responseBody !== undefined ? { responseBody } : {}),
      timestamp: record.timestamp,
      ...(record.duration !== undefined ? { duration: record.duration } : {}),
      ...(record.transferSize !== undefined ? { transferSize: record.transferSize } : {}),
    }

    if (typeof maskCallback === 'function') {
      let masked: PostHogCapturedNetworkRequest | null | undefined
      try {
        masked = maskCallback(requestObj)
      } catch {
        this._logMaskFailureOnce()
        return
      }
      if (masked === null || masked === undefined) {
        return
      }
      requestObj = masked
    }

    // Re-check runtime capture & lifecycle gates AFTER callback returns.
    if (record.enqueuedClearEpoch !== this._clearEpoch) {
      return
    }
    if (!this._isStartValidForProcessing(record.start)) {
      return
    }

    const postGates = this._resolvedPayloadGates(record.start)
    const sanitizeStringHeaders = (raw: unknown): Record<string, string> | undefined => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined
      }
      const cleaned: Record<string, string> = {}
      let count = 0
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string') {
          cleaned[k] = v
          count++
        }
      }
      return count > 0 ? cleaned : undefined
    }

    let wireItem: Record<string, unknown>
    try {
      if (typeof requestObj !== 'object' || requestObj === null || typeof requestObj.url !== 'string') {
        return
      }
      const finalRequestHeaders = postGates.headers ? sanitizeStringHeaders(requestObj.requestHeaders) : undefined
      const finalResponseHeaders = postGates.headers ? sanitizeStringHeaders(requestObj.responseHeaders) : undefined
      const finalRequestBody =
        postGates.bodies && typeof requestObj.requestBody === 'string' ? requestObj.requestBody : undefined
      const finalResponseBody =
        postGates.bodies && typeof requestObj.responseBody === 'string' ? requestObj.responseBody : undefined

      wireItem = {
        name: requestObj.url,
        method: requestObj.method ?? record.method,
        timestamp: requestObj.timestamp ?? record.timestamp,
        initiatorType: 'fetch',
        entryType: 'resource',
      }
      if (requestObj.statusCode !== undefined) {
        wireItem['responseStatus'] = requestObj.statusCode
      }
      if (requestObj.duration !== undefined) {
        wireItem['duration'] = Math.max(0, Math.round(requestObj.duration))
      }
      if (requestObj.transferSize !== undefined) {
        wireItem['transferSize'] = requestObj.transferSize
      }
      if (finalRequestHeaders !== undefined) {
        wireItem['requestHeaders'] = finalRequestHeaders
      }
      if (finalResponseHeaders !== undefined) {
        wireItem['responseHeaders'] = finalResponseHeaders
      }
      if (finalRequestBody !== undefined) {
        wireItem['requestBody'] = finalRequestBody
      }
      if (finalResponseBody !== undefined) {
        wireItem['responseBody'] = finalResponseBody
      }
    } catch {
      if (typeof maskCallback === 'function') {
        this._logMaskFailureOnce()
      }
      return
    }

    const meta: PostHogCapturedNetworkEventMeta = {
      startMirrorState: record.start.mirrorState,
      startReplayActivationGeneration: record.start.replayActivationGeneration,
      startStopGeneration: record.start.stopGeneration,
      startLifecycleGeneration: record.start.lifecycleGeneration,
      sessionId: record.start.sessionId || null,
    }

    this._host.emitNetworkEvent(wireItem, record.timestamp, meta)
  }

  private _logMaskFailureOnce(): void {
    if (this._hasLoggedMaskFailure) {
      return
    }
    this._hasLoggedMaskFailure = true
    this._host.logWarning('maskCapturedNetworkRequest threw an error; dropping captured network record.')
  }

  // MARK: - XMLHttpRequest patching

  private _installXhrPatch(): void {
    if (typeof XMLHttpRequest === 'undefined' || !XMLHttpRequest.prototype) {
      return
    }
    const proto = XMLHttpRequest.prototype as typeof XMLHttpRequest.prototype & { [XHR_PATCH_MARKER]?: boolean }
    this._patchedXhrProto = proto
    this._originalXhrOpen = proto.open
    this._originalXhrSetRequestHeader = proto.setRequestHeader
    this._originalXhrSend = proto.send

    const self = this
    const origOpen = this._originalXhrOpen
    const origSetHeader = this._originalXhrSetRequestHeader
    const origSend = this._originalXhrSend

    const wrappedOpen = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]) {
      if (self._installed && self._bypassDepth === 0) {
        try {
          // If called synchronously inside globalThis.fetch (e.g. React Native's whatwg-fetch),
          // claim ownership here so the fetch wrapper does not record a duplicate.
          const currentFetch = self._activeFetchFrames[self._activeFetchFrames.length - 1]
          let claimedSyncFetch = false
          if (currentFetch) {
            currentFetch.spawnedXhr = true
            claimedSyncFetch = true
          }
          self._xhrStates.set(this, {
            method: String(method || 'GET').toUpperCase(),
            rawUrl: String(url),
            requestHeaders: {},
            claimedSyncFetch,
          })
        } catch {
          // Never interfere with the app's XHR.open call.
        }
      }
      return (origOpen as (...args: any[]) => void).apply(this, [method, url, ...rest])
    } as typeof XMLHttpRequest.prototype.open

    const wrappedSetHeader = function (this: XMLHttpRequest, name: string, value: string) {
      if (self._installed) {
        try {
          const state = self._xhrStates.get(this)
          if (state) {
            const lower = String(name).toLowerCase()
            const val = String(value)
            state.requestHeaders[lower] =
              state.requestHeaders[lower] !== undefined ? `${state.requestHeaders[lower]}, ${val}` : val
          }
        } catch {
          // Never interfere with the app's XHR.setRequestHeader call.
        }
      }
      return origSetHeader.call(this, name, value)
    }

    const wrappedSend = function (this: XMLHttpRequest, body?: any) {
      if (self._installed) {
        try {
          const state = self._xhrStates.get(this)
          if (state) {
            const urlInfo = self._shouldCaptureRequestUrl(state.rawUrl, state.requestHeaders)
            if (urlInfo && !state.claimedSyncFetch) {
              // Claim the oldest matching in-flight fetch (e.g. an async pre-wrapped fetch that
              // awaited before delegating to whatwg-fetch) so wrappedFetch does not double-record.
              const match = self._inFlightFetches.find(
                (entry) => !entry.claimedByXhr && entry.method === state.method && entry.cleanUrl === urlInfo.cleanUrl
              )
              if (match) {
                match.claimedByXhr = true
              }
            }
            const start = urlInfo ? self._captureStartSnapshot() : null
            if (!urlInfo || !start) {
              state.skip = true
            } else {
              state.urlInfo = urlInfo
              state.start = start
              state.startTime = Date.now()
              state.requestBodySize = measureRequestBodyBytes(body)
              if (start.captureBodiesAtStart) {
                state.requestBody = captureRequestBody(body, state.method, state.requestHeaders, urlInfo.hostname)
              }
              self._attachXhrListeners(this, state)
            }
          }
        } catch {
          // Never interfere with the app's XHR.send call.
        }
      }
      return origSend.call(this, body)
    }

    this._wrappedXhrOpen = wrappedOpen
    this._wrappedXhrSetRequestHeader = wrappedSetHeader
    this._wrappedXhrSend = wrappedSend
    proto.open = wrappedOpen
    proto.setRequestHeader = wrappedSetHeader
    proto.send = wrappedSend

    Object.defineProperty(proto, XHR_PATCH_MARKER, {
      value: true,
      configurable: true,
      enumerable: false,
    })
  }

  private _uninstallXhrPatch(): void {
    const proto = this._patchedXhrProto
    if (!proto) {
      return
    }
    if (this._originalXhrOpen && proto.open === this._wrappedXhrOpen) {
      proto.open = this._originalXhrOpen
    }
    if (this._originalXhrSetRequestHeader && proto.setRequestHeader === this._wrappedXhrSetRequestHeader) {
      proto.setRequestHeader = this._originalXhrSetRequestHeader
    }
    if (this._originalXhrSend && proto.send === this._wrappedXhrSend) {
      proto.send = this._originalXhrSend
    }
    try {
      delete proto[XHR_PATCH_MARKER]
    } catch {
      // Ignore if non-configurable.
    }
    this._patchedXhrProto = undefined
    this._originalXhrOpen = undefined
    this._originalXhrSetRequestHeader = undefined
    this._originalXhrSend = undefined
    this._wrappedXhrOpen = undefined
    this._wrappedXhrSetRequestHeader = undefined
    this._wrappedXhrSend = undefined
  }

  private _attachXhrListeners(xhr: XMLHttpRequest, state: XhrTrackState): void {
    const markIncomplete = (): void => {
      state.abortedOrErrored = true
    }
    const onLoadEnd = (): void => {
      if (typeof xhr.removeEventListener === 'function') {
        xhr.removeEventListener('abort', markIncomplete)
        xhr.removeEventListener('error', markIncomplete)
        xhr.removeEventListener('timeout', markIncomplete)
        xhr.removeEventListener('loadend', onLoadEnd)
      }
      if (state.completed || state.skip || !state.urlInfo || !state.start || state.startTime === undefined) {
        return
      }
      state.completed = true
      try {
        this._finalizeXhr(xhr, state)
      } catch {
        // Never throw into the app's XHR callbacks.
      }
    }

    if (typeof xhr.addEventListener === 'function') {
      xhr.addEventListener('abort', markIncomplete)
      xhr.addEventListener('error', markIncomplete)
      xhr.addEventListener('timeout', markIncomplete)
      xhr.addEventListener('loadend', onLoadEnd)
    }
  }

  private _finalizeXhr(xhr: XMLHttpRequest, state: XhrTrackState): void {
    const urlInfo = state.urlInfo!
    const start = state.start!
    const startTime = state.startTime!
    const endTime = Date.now()
    const duration = Math.max(0, endTime - startTime)

    const rawStatus = typeof xhr.status === 'number' && xhr.status > 0 ? xhr.status : undefined
    const incomplete = state.abortedOrErrored === true || rawStatus === undefined
    const statusCode = rawStatus

    const rawResponseHeaders =
      statusCode !== undefined && typeof xhr.getAllResponseHeaders === 'function'
        ? parseRawResponseHeaders(xhr.getAllResponseHeaders())
        : undefined

    const enqueueXhr = (
      responseBody: CapturedBodyPayload | undefined,
      responseBodyByteCount: number | undefined
    ): void => {
      const transferSize = this._computeTransferSize(
        state.method,
        statusCode,
        incomplete,
        state.requestBodySize,
        rawResponseHeaders,
        responseBodyByteCount
      )

      const copiedBodyBytes = (state.requestBody?.byteLength ?? 0) + (responseBody?.byteLength ?? 0)

      this._enqueueRecord({
        start,
        urlInfo,
        method: state.method,
        statusCode,
        timestamp: startTime,
        duration,
        transferSize,
        rawRequestHeaders: state.requestHeaders,
        rawResponseHeaders,
        requestBody: state.requestBody,
        responseBody,
        copiedBodyBytes,
      })
    }

    let responseBody: CapturedBodyPayload | undefined
    let responseBodyByteCount: number | undefined

    if (!incomplete && statusCode !== undefined && rawResponseHeaders) {
      const preCheck = evaluateResponseBodyPreCheck(state.method, statusCode, rawResponseHeaders, urlInfo.hostname)
      if (start.captureBodiesAtStart && this._canStillCopyBody(start)) {
        if (preCheck.action === 'marker') {
          responseBody = preCheck.payload
        } else if (preCheck.action === 'copy') {
          const responseType = xhr.responseType ?? ''
          if (responseType === '' || responseType === 'text') {
            try {
              const text = xhr.responseText
              if (typeof text === 'string' && text.length > 0) {
                const classified = classifyCapturedTextBody(text)
                if (classified) {
                  responseBody = classified.payload
                  responseBodyByteCount = classified.byteLength
                }
              }
            } catch {
              // Omit failed response body read without failing the request record.
            }
          } else if (responseType === 'json') {
            try {
              if (xhr.response !== null && xhr.response !== undefined) {
                const text = JSON.stringify(xhr.response)
                if (typeof text === 'string' && text.length > 0) {
                  const classified = classifyCapturedTextBody(text)
                  if (classified) {
                    responseBody = classified.payload
                    responseBodyByteCount = classified.byteLength
                  }
                }
              }
            } catch {
              // Omit failed JSON serialization without failing the request record.
            }
          } else if (responseType === 'blob') {
            // Never touch xhr.responseText for 'blob' (InvalidStateError).
            // React Native's whatwg-fetch uses xhr.responseType = 'blob', so read eligible blobs off-path via FileReader.
            try {
              const blob = xhr.response
              if (typeof Blob === 'function' && blob instanceof Blob) {
                const blobSize = blob.size
                if (typeof blobSize === 'number' && Number.isFinite(blobSize)) {
                  if (blob.type && isExcludedBodyContentType(blob.type, true)) {
                    enqueueXhr(undefined, blobSize)
                    return
                  }
                  if (blobSize <= 0) {
                    enqueueXhr(undefined, 0)
                    return
                  }
                  if (blobSize > MAX_NETWORK_BODY_BYTES) {
                    enqueueXhr({ kind: 'too-large', byteLength: 0 }, blobSize)
                    return
                  }
                  if (typeof FileReader !== 'function') {
                    enqueueXhr(undefined, blobSize)
                    return
                  }
                  const reader = new FileReader()
                  let settled = false
                  const finishBlob = (
                    bodyPayload: CapturedBodyPayload | undefined,
                    byteCount: number | undefined
                  ): void => {
                    if (settled) {
                      return
                    }
                    settled = true
                    if (!this._installed) {
                      return
                    }
                    try {
                      enqueueXhr(bodyPayload, byteCount)
                    } catch {
                      // Never throw uncaught from async FileReader callbacks into the host app.
                    }
                  }
                  reader.onload = () => {
                    try {
                      if (!this._canStillCopyBody(start)) {
                        finishBlob(undefined, blobSize)
                        return
                      }
                      const result = reader.result
                      if (typeof result !== 'string' || result.length === 0 || result.includes('\uFFFD')) {
                        finishBlob(undefined, blobSize)
                        return
                      }
                      const classified = classifyCapturedTextBody(result)
                      finishBlob(classified?.payload, classified?.byteLength ?? blobSize)
                    } catch {
                      finishBlob(undefined, blobSize)
                    }
                  }
                  reader.onerror = () => {
                    finishBlob(undefined, blobSize)
                  }
                  reader.onabort = () => {
                    finishBlob(undefined, blobSize)
                  }
                  reader.readAsText(blob)
                  return
                }
              }
            } catch {
              // Omit failed blob response body read without failing the request record.
            }
          }
          // Never touch xhr.responseText for 'arraybuffer' or 'document' (InvalidStateError).
        }
      }
    }

    enqueueXhr(responseBody, responseBodyByteCount)
  }

  // MARK: - globalThis.fetch patching (composes with patchFetchForTracingHeaders, captures expo/fetch)

  private _installFetchPatch(): void {
    const globalAny = globalThis as unknown as { fetch?: PatchedFetch }
    const currentFetch = globalAny.fetch
    if (typeof currentFetch !== 'function') {
      return
    }

    this._originalFetch = currentFetch
    const self = this

    const wrappedFetch: PatchedFetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      if (!self._installed || self._bypassDepth > 0) {
        return currentFetch.call(globalThis, input, init)
      }

      const fetchFrame = { spawnedXhr: false }
      self._activeFetchFrames.push(fetchFrame)

      const startTime = Date.now()
      let rawUrl = ''
      let method = 'GET'
      let requestHeaders: Record<string, string> = {}
      let requestBodyRaw: unknown = undefined

      try {
        if (typeof input === 'string') {
          rawUrl = input
        } else if (typeof URL !== 'undefined' && input instanceof URL) {
          rawUrl = input.toString()
        } else if (typeof Request !== 'undefined' && input instanceof Request) {
          rawUrl = input.url
          method = input.method || 'GET'
          requestHeaders = normalizeHeaderMap(input.headers)
        } else if (input && typeof input === 'object' && typeof (input as { url?: unknown }).url === 'string') {
          rawUrl = (input as { url: string }).url
          if (typeof (input as { method?: unknown }).method === 'string') {
            method = (input as { method: string }).method
          }
          if ((input as { headers?: unknown }).headers) {
            requestHeaders = normalizeHeaderMap((input as { headers: unknown }).headers)
          }
        }
        if (init?.method) {
          method = init.method
        }
        method = String(method || 'GET').toUpperCase()
        if (init?.headers) {
          requestHeaders = normalizeHeaderMap(init.headers)
        }
        if (init && 'body' in init) {
          requestBodyRaw = init.body
        }
      } catch {
        // Ignore inspection errors before calling original fetch.
      }

      let fetchPromise: Promise<Response>
      try {
        fetchPromise = currentFetch.call(globalThis, input, init)
      } finally {
        self._activeFetchFrames.pop()
      }

      // If the underlying fetch implementation synchronously spawned an XMLHttpRequest
      // (React Native's `whatwg-fetch`), XHR already captured this request — return untouched.
      if (fetchFrame.spawnedXhr) {
        return fetchPromise
      }

      // Non-XHR fetch (e.g. `expo/fetch`, custom fetch): capture here.
      let urlInfo: CleanedUrlInfo | null = null
      let start: StartSnapshot | null = null
      let capturedReqBody: CapturedBodyPayload | undefined
      let requestBodySize: number | undefined

      try {
        urlInfo = self._shouldCaptureRequestUrl(rawUrl, requestHeaders)
        start = urlInfo ? self._captureStartSnapshot() : null
        if (urlInfo && start) {
          requestBodySize = measureRequestBodyBytes(requestBodyRaw)
          if (start.captureBodiesAtStart) {
            capturedReqBody = captureRequestBody(requestBodyRaw, method, requestHeaders, urlInfo.hostname)
          }
        }
      } catch {
        return fetchPromise
      }

      if (!urlInfo || !start) {
        return fetchPromise
      }

      const capturedUrlInfo = urlInfo
      const capturedStart = start
      const inFlightEntry = {
        method,
        cleanUrl: capturedUrlInfo.cleanUrl,
        claimedByXhr: false,
      }
      self._inFlightFetches.push(inFlightEntry)

      const removeInFlight = (): void => {
        const idx = self._inFlightFetches.indexOf(inFlightEntry)
        if (idx !== -1) {
          self._inFlightFetches.splice(idx, 1)
        }
      }

      return fetchPromise.then(
        (response) => {
          removeInFlight()
          try {
            const isStreamingResponse = Boolean(
              response &&
              typeof response === 'object' &&
              response.body &&
              typeof (response.body as ReadableStream<Uint8Array>).getReader === 'function'
            )
            if (inFlightEntry.claimedByXhr && !isStreamingResponse) {
              return response
            }
            return self._handleFetchResponse(
              response,
              capturedUrlInfo,
              capturedStart,
              method,
              startTime,
              requestHeaders,
              capturedReqBody,
              requestBodySize
            )
          } catch {
            return response
          }
        },
        (error) => {
          removeInFlight()
          if (inFlightEntry.claimedByXhr) {
            throw error
          }
          try {
            const endTime = Date.now()
            self._enqueueRecord({
              start: capturedStart,
              urlInfo: capturedUrlInfo,
              method,
              statusCode: undefined,
              timestamp: startTime,
              duration: Math.max(0, endTime - startTime),
              transferSize: undefined,
              rawRequestHeaders: requestHeaders,
              rawResponseHeaders: undefined,
              requestBody: capturedReqBody,
              responseBody: undefined,
              copiedBodyBytes: capturedReqBody?.byteLength ?? 0,
            })
          } catch {
            // Never swallow the app's fetch rejection.
          }
          throw error
        }
      )
    }

    Object.defineProperty(wrappedFetch, FETCH_PATCH_MARKER, {
      value: { controller: this },
      configurable: true,
      enumerable: false,
    })

    this._wrappedFetch = wrappedFetch
    globalAny.fetch = wrappedFetch
  }

  private _uninstallFetchPatch(): void {
    const globalAny = globalThis as unknown as { fetch?: PatchedFetch }
    if (this._wrappedFetch && this._originalFetch && globalAny.fetch === this._wrappedFetch) {
      globalAny.fetch = this._originalFetch
    }
    this._wrappedFetch = undefined
    this._originalFetch = undefined
  }

  private _handleFetchResponse(
    response: Response,
    urlInfo: CleanedUrlInfo,
    start: StartSnapshot,
    method: string,
    startTime: number,
    requestHeaders: Record<string, string>,
    requestBody: CapturedBodyPayload | undefined,
    requestBodySize: number | undefined
  ): Response {
    const statusCode = typeof response.status === 'number' && response.status > 0 ? response.status : undefined
    const rawResponseHeaders = normalizeHeaderMap(response.headers)
    const preCheck = evaluateResponseBodyPreCheck(method, statusCode, rawResponseHeaders, urlInfo.hostname)

    const emitImmediate = (resBody?: CapturedBodyPayload, resBytes?: number, incomplete = false): void => {
      const endTime = Date.now()
      const transferSize = this._computeTransferSize(
        method,
        statusCode,
        incomplete,
        requestBodySize,
        rawResponseHeaders,
        resBytes
      )
      this._enqueueRecord({
        start,
        urlInfo,
        method,
        statusCode,
        timestamp: startTime,
        duration: Math.max(0, endTime - startTime),
        transferSize,
        rawRequestHeaders: requestHeaders,
        rawResponseHeaders,
        requestBody,
        responseBody: resBody,
        copiedBodyBytes: (requestBody?.byteLength ?? 0) + (resBody?.byteLength ?? 0),
      })
    }

    if (!start.captureBodiesAtStart || !this._canStillCopyBody(start)) {
      emitImmediate(undefined, undefined, false)
      return response
    }

    if (preCheck.action === 'omit') {
      emitImmediate(undefined, undefined, false)
      return response
    }

    if (preCheck.action === 'marker') {
      emitImmediate(preCheck.payload, undefined, false)
      return response
    }

    // Step 4: Eligible response body — passively copy only as the app reads it (never read ahead).
    const rawBody = response.body as ReadableStream<Uint8Array> | null | undefined
    if (
      rawBody &&
      typeof rawBody.getReader === 'function' &&
      typeof ReadableStream === 'function' &&
      typeof TextDecoder === 'function'
    ) {
      return this._wrapStreamingFetchResponse(
        response,
        rawBody,
        urlInfo,
        start,
        method,
        startTime,
        requestHeaders,
        rawResponseHeaders,
        requestBody,
        requestBodySize
      )
    }

    // Fallback for response objects without a ReadableStream `.body` (e.g. RN/test mock Response):
    // wrap `text()` / `json()` lazily so we still never read ahead and still defer post-copy work to a macrotask.
    return this._wrapNonStreamingFetchResponse(
      response,
      urlInfo,
      start,
      method,
      startTime,
      requestHeaders,
      rawResponseHeaders,
      requestBody,
      requestBodySize
    )
  }

  private _wrapStreamingFetchResponse(
    response: Response,
    sourceStream: ReadableStream<Uint8Array>,
    urlInfo: CleanedUrlInfo,
    start: StartSnapshot,
    method: string,
    startTime: number,
    requestHeaders: Record<string, string>,
    rawResponseHeaders: Record<string, string>,
    requestBody: CapturedBodyPayload | undefined,
    requestBodySize: number | undefined
  ): Response {
    const statusCode = typeof response.status === 'number' && response.status > 0 ? response.status : undefined
    const self = this
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let chunks: Uint8Array[] = []
    let totalBytes = 0
    let overflowed = false
    let copyDisabled = false
    let finalized = false

    const finalize = (incomplete: boolean): void => {
      if (finalized) {
        return
      }
      finalized = true
      const endTime = Date.now()
      let responseBody: CapturedBodyPayload | undefined
      if (!incomplete && !copyDisabled) {
        if (overflowed) {
          responseBody = { kind: 'too-large', byteLength: 0 }
        } else if (totalBytes > 0) {
          const merged = concatUint8Arrays(chunks, totalBytes)
          responseBody = {
            kind: 'bytes',
            bytes: merged,
            contentType: rawResponseHeaders['content-type'],
            byteLength: merged.byteLength,
          }
        }
      }
      chunks = []
      const transferSize = self._computeTransferSize(
        method,
        statusCode,
        incomplete,
        requestBodySize,
        rawResponseHeaders,
        incomplete ? undefined : totalBytes
      )
      self._enqueueRecord({
        start,
        urlInfo,
        method,
        statusCode,
        timestamp: startTime,
        duration: Math.max(0, endTime - startTime),
        transferSize,
        rawRequestHeaders: requestHeaders,
        rawResponseHeaders,
        requestBody,
        responseBody,
        copiedBodyBytes: (requestBody?.byteLength ?? 0) + (responseBody?.byteLength ?? 0),
      })
    }

    let bodyDisturbed = false

    const ensureReader = (): ReadableStreamDefaultReader<Uint8Array> => {
      if (!reader) {
        bodyDisturbed = true
        // Read `response.body` dynamically in case `response.clone()` teed the original stream before first read.
        const currentStream = (response.body as ReadableStream<Uint8Array> | null) ?? sourceStream
        reader = currentStream.getReader()
      }
      return reader
    }

    const teedStream = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            const activeReader = ensureReader()
            // Loop over legal zero-length chunks so pull() never returns without enqueueing or closing.
            while (true) {
              const { done, value } = await activeReader.read()
              if (done) {
                finalize(false)
                controller.close()
                return
              }
              if (value && value.byteLength > 0) {
                try {
                  if (!copyDisabled && !overflowed) {
                    if (!self._canStillCopyBody(start)) {
                      // Replay stopped or body capture turned off mid-stream: discard partial buffer.
                      copyDisabled = true
                      chunks = []
                    } else if (totalBytes + value.byteLength > MAX_NETWORK_BODY_BYTES) {
                      overflowed = true
                      chunks = []
                      totalBytes += value.byteLength
                    } else {
                      chunks.push(new Uint8Array(value))
                      totalBytes += value.byteLength
                    }
                  } else {
                    totalBytes += value.byteLength
                  }
                } catch {
                  copyDisabled = true
                  chunks = []
                }
                controller.enqueue(value)
                return
              }
            }
          } catch (err) {
            // Forward the underlying transport error to the app unchanged while dropping partial body.
            chunks = []
            finalize(true)
            controller.error(err)
          }
        },
        async cancel(reason) {
          chunks = []
          finalize(true)
          const activeReader = ensureReader()
          await activeReader.cancel(reason)
        },
      },
      // `highWaterMark: 0` keeps pull() strictly lazy until the app actually reads, preserving
      // `response.bodyUsed === false` and `response.clone()` before consumption.
      { highWaterMark: 0 }
    )

    const readAllBytes = async (): Promise<Uint8Array> => {
      bodyDisturbed = true
      const streamReader = teedStream.getReader()
      const parts: Uint8Array[] = []
      let len = 0
      while (true) {
        const { done, value } = await streamReader.read()
        if (done) {
          break
        }
        if (value) {
          parts.push(value)
          len += value.byteLength
        }
      }
      return concatUint8Arrays(parts, len)
    }

    return new Proxy(response, {
      get(target, prop) {
        if (prop === 'body') {
          return teedStream
        }
        if (prop === 'bodyUsed') {
          return bodyDisturbed || teedStream.locked || target.bodyUsed
        }
        if (prop === 'text') {
          return async () => {
            const bytes = await readAllBytes()
            return new TextDecoder().decode(bytes)
          }
        }
        if (prop === 'json') {
          return async () => {
            const bytes = await readAllBytes()
            return JSON.parse(new TextDecoder().decode(bytes))
          }
        }
        if (prop === 'arrayBuffer') {
          return async () => {
            const bytes = await readAllBytes()
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
          }
        }
        if (prop === 'bytes') {
          return async () => readAllBytes()
        }
        if (prop === 'blob' && typeof Blob === 'function') {
          return async () => {
            const bytes = await readAllBytes()
            return new Blob([bytes as any], {
              type: rawResponseHeaders['content-type'] ?? '',
              lastModified: Date.now(),
            })
          }
        }
        // Pass `target` (never `receiver`) so WHATWG Response private-slot getters (`ok`, `status`,
        // `headers`, `url`, `type`, `redirected`) pass brand checks.
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }

  private _wrapNonStreamingFetchResponse(
    response: Response,
    urlInfo: CleanedUrlInfo,
    start: StartSnapshot,
    method: string,
    startTime: number,
    requestHeaders: Record<string, string>,
    rawResponseHeaders: Record<string, string>,
    requestBody: CapturedBodyPayload | undefined,
    requestBodySize: number | undefined
  ): Response {
    const statusCode = typeof response.status === 'number' && response.status > 0 ? response.status : undefined
    const self = this
    let finalized = false

    const finalizeText = (text: string | undefined, incomplete: boolean): void => {
      if (finalized) {
        return
      }
      finalized = true
      const endTime = Date.now()
      let responseBody: CapturedBodyPayload | undefined
      let resBytes: number | undefined
      if (!incomplete && typeof text === 'string' && text.length > 0 && self._canStillCopyBody(start)) {
        const classified = classifyCapturedTextBody(text)
        if (classified) {
          responseBody = classified.payload
          resBytes = classified.byteLength
        }
      }
      const transferSize = self._computeTransferSize(
        method,
        statusCode,
        incomplete,
        requestBodySize,
        rawResponseHeaders,
        incomplete ? undefined : resBytes
      )
      self._enqueueRecord({
        start,
        urlInfo,
        method,
        statusCode,
        timestamp: startTime,
        duration: Math.max(0, endTime - startTime),
        transferSize,
        rawRequestHeaders: requestHeaders,
        rawResponseHeaders,
        requestBody,
        responseBody,
        copiedBodyBytes: (requestBody?.byteLength ?? 0) + (responseBody?.byteLength ?? 0),
      })
    }

    return new Proxy(response, {
      get(target, prop) {
        if (prop === 'text' && typeof target.text === 'function') {
          return async () => {
            try {
              const text = await target.text()
              finalizeText(text, false)
              return text
            } catch (err) {
              finalizeText(undefined, true)
              throw err
            }
          }
        }
        if (prop === 'json' && typeof target.json === 'function') {
          return async () => {
            try {
              const data = await target.json()
              let serialized: string | undefined
              try {
                serialized = JSON.stringify(data)
              } catch {
                serialized = undefined
              }
              finalizeText(serialized, false)
              return data
            } catch (err) {
              finalizeText(undefined, true)
              throw err
            }
          }
        }
        if (
          (prop === 'arrayBuffer' || prop === 'blob' || prop === 'bytes') &&
          typeof (target as unknown as Record<string, unknown>)[prop] === 'function'
        ) {
          return async () => {
            try {
              const result = await (target as unknown as Record<string, () => Promise<unknown>>)[prop]()
              finalizeText(undefined, false)
              return result
            } catch (err) {
              finalizeText(undefined, true)
              throw err
            }
          }
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }

  private _computeTransferSize(
    method: string,
    statusCode: number | undefined,
    incomplete: boolean,
    requestBodySize: number | undefined,
    responseHeaders: Record<string, string> | undefined,
    observedResponseBytes: number | undefined
  ): number | undefined {
    if (incomplete || statusCode === undefined) {
      return undefined
    }
    const responseSize =
      method === 'HEAD' || isBodylessResponseStatus(statusCode)
        ? 0
        : (observedResponseBytes ?? parseContentLength(responseHeaders))
    if (requestBodySize === undefined || responseSize === undefined) {
      return undefined
    }
    const total = requestBodySize + responseSize
    return total > 0 ? total : undefined
  }
}

export { BODY_TOO_LARGE_MARKER }
