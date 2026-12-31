import type {
  PostHogCapturedNetworkEventMeta,
  PostHogSessionReplayNetworkMirrorState,
  PostHogSessionReplayNetworkState,
} from '@posthog/react-native-plugin'
import type { PostHogCapturedNetworkRequest, PostHogSessionReplayConfig } from '../types'
import { getPlatformOS } from '../utils'
import {
  BodyCheck,
  CapturedBodyPayload,
  CleanedUrlInfo,
  MAX_NETWORK_BODY_BYTES,
  cleanRecordedUrl,
  extractCharset,
  isExcludedBodyContentType,
  isHostOnDenyList,
  isOwnIngestionRequest,
  isUndecodedContentEncoding,
  isWebSocketUpgrade,
  parseContentLength,
  parseRemoteNetworkCaptureConfig,
  redactHeaders,
  utf8Length,
} from './network-payload-cleaner'

const FETCH_PATCH_MARKER = '__posthog_rn_replay_network_fetch_patched__'
const XHR_PATCH_MARKER = '__posthog_rn_replay_network_xhr_patched__'

const MAX_PENDING_NETWORK_RECORDS = 32
// Records without headers, bodies or a callback are small and cheap. Same limit as posthog-ios and posthog-android.
const MAX_PENDING_NETWORK_TIMING_RECORDS = 1024
const MAX_PENDING_NETWORK_BODY_BYTES = 16_000_000
// About half a 60 fps frame, so scrubbing a large body or a full queue leaves the JS thread time to render between slices.
const DRAIN_TIME_BUDGET_MS = 8

type FetchFn = typeof fetch
type PatchedFetch = FetchFn & { [FETCH_PATCH_MARKER]?: { controller: PostHogReplayNetworkCapture } }
type PatchedXhrProto = typeof XMLHttpRequest.prototype & {
  [XHR_PATCH_MARKER]?: { controller: PostHogReplayNetworkCapture }
}

let activeNetworkCaptureController: PostHogReplayNetworkCapture | undefined

// Shared by every client: only one controller patches the globals, but any client can send SDK requests through them.
let captureBypassDepth = 0
const inFlightOwnRequests = new Map<string, number>()

// Body bytes in memory outside the queue: blobs that are being read, and bodies that native has not answered for.
// Shared because every client uses one bridge, and neither ends when its client does.
interface HeldBody {
  bytes: number
  isBlobRead: boolean
  since: number
}
const heldBodies = new Set<HeldBody>()
let heldBodyBytes = 0
let runningBlobReads = 0

const releaseHeldBody = (body: HeldBody): void => {
  if (heldBodies.delete(body)) {
    heldBodyBytes -= body.bytes
    runningBlobReads -= body.isBlobRead ? 1 : 0
  }
}

/** Returns a function that gives the room back; only its first call counts. */
const holdBody = (bytes: number, isBlobRead: boolean): (() => void) => {
  const body: HeldBody = { bytes, isBlobRead, since: Date.now() }
  heldBodies.add(body)
  heldBodyBytes += bytes
  runningBlobReads += isBlobRead ? 1 : 0
  return () => releaseHeldBody(body)
}

const expireHeldBodies = (timeoutMs: number): void => {
  const now = Date.now()
  for (const body of heldBodies) {
    const elapsed = now - body.since
    // A negative value means the wall clock moved back, so waiting for it could block bodies for hours.
    if (elapsed >= 0 && elapsed < timeoutMs) {
      return
    }
    releaseHeldBody(body)
  }
}

// Equal for the spellings of one URL that `new URL()` or `new Request()` in an app's fetch wrapper can produce.
const ownRequestKey = ({ protocol, hostname, port, pathname, cleanUrl }: CleanedUrlInfo): string => {
  const queryStart = cleanUrl.indexOf('?')
  const query = queryStart === -1 ? '' : cleanUrl.slice(queryStart)
  return `${protocol}//${hostname}:${port}${pathname}${query}`
}

/**
 * Sends one of the PostHog SDK's own requests (such as `/array/<token>/config` on assets hosts) without
 * recording it. The depth covers `fetch` / `XMLHttpRequest` calls made synchronously, whatever their URL.
 * The in-flight URL covers an app's fetch wrapper that awaits before it delegates.
 */
export const runWithoutNetworkCapture = <T>(url: string, send: () => Promise<T>): Promise<T> => {
  const urlInfo = cleanRecordedUrl(url)
  const key = urlInfo ? ownRequestKey(urlInfo) : undefined
  const release = (): void => {
    if (key === undefined) {
      return
    }
    const remaining = (inFlightOwnRequests.get(key) ?? 0) - 1
    if (remaining > 0) {
      inFlightOwnRequests.set(key, remaining)
    } else {
      inFlightOwnRequests.delete(key)
    }
  }
  if (key !== undefined) {
    inFlightOwnRequests.set(key, (inFlightOwnRequests.get(key) ?? 0) + 1)
  }
  captureBypassDepth += 1
  try {
    const response = send()
    void Promise.resolve(response).then(release, release)
    return response
  } catch (error) {
    release()
    throw error
  } finally {
    captureBypassDepth -= 1
  }
}

const BODY_METHODS: ReadonlySet<PropertyKey> = new Set(['text', 'json', 'arrayBuffer', 'bytes', 'blob', 'formData'])

/** The proxy has to return such a property as it is, so capture cannot see how the app uses it. */
const isReadOnly = (own: PropertyDescriptor | undefined): boolean => own?.writable === false && !own.configurable

type XhrBodyMember = 'responseText' | 'response'

/** Every definition of `prop` that `target` has, the one that applies first. */
const findDescriptors = (target: object | null, prop: PropertyKey): PropertyDescriptor[] => {
  const found: PropertyDescriptor[] = []
  for (let owner = target; owner; owner = Object.getPrototypeOf(owner)) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, prop)
    if (descriptor) {
      found.push(descriptor)
    }
  }
  return found
}

const isPlatformResponse = (response: object): boolean => typeof Response === 'function' && response instanceof Response

/** The body members of the global Response, as they were when capture started. */
class PlatformResponseMembers {
  private readonly _prototype = typeof Response === 'function' ? Response.prototype : undefined
  private readonly _originals = new Map(['body', ...BODY_METHODS].map((prop) => [prop, this._find(prop)]))

  /** True when app code changed the member on the class itself since then: it may give decrypted data. */
  isChanged(response: object, prop: PropertyKey): boolean {
    if (!isPlatformResponse(response) || Response.prototype !== this._prototype) {
      return false
    }
    const original = this._originals.get(prop)
    const current = this._find(prop)
    return current?.get !== original?.get || current?.value !== original?.value
  }

  private _find(prop: PropertyKey): PropertyDescriptor | undefined {
    return findDescriptors(this._prototype ?? null, prop)[0]
  }
}

/**
 * Reads `body` once for the app. It is replaced when app code defined it on the response, in a subclass or on the global
 * Response itself: that one can give decrypted data. Not detected are a Proxy that gives another `body`, and a getter
 * that was replaced on another class, such as the one of expo/fetch.
 */
const readBody = (
  response: Response,
  platform: PlatformResponseMembers | undefined
): { source: unknown; isReplaced: boolean } => {
  // Before the read, because a getter can put the stream on the response.
  const isReplaced = orUndefined(
    () =>
      platform?.isChanged(response, 'body') ||
      findDescriptors(response, 'body').length > 1 ||
      (isPlatformResponse(response) && !findDescriptors(Response.prototype, 'body').some(({ get }) => get))
  )
  return { source: response.body, isReplaced: isReplaced ?? true }
}

/**
 * The same for the read methods. Compares functions, so it also finds a Proxy or a subclass of Response, and checks
 * all of them, because one can be built on another. A plain object has no class to compare with, and a method that was
 * replaced on a class other than the global Response is not detected.
 */
const hasReplacedBodyMethod = (response: object, platform: PlatformResponseMembers | undefined): boolean => {
  try {
    const isPlatform = isPlatformResponse(response)
    const base: object = isPlatform ? Response.prototype : (Object.getPrototypeOf(response) ?? {})
    return [...BODY_METHODS].some(
      (method) =>
        (isPlatform || method in base) &&
        (Reflect.get(response, method, response) !== Reflect.get(base, method, response) ||
          platform?.isChanged(response, method))
    )
  } catch {
    return true
  }
}

/** For work that capture does on a body: an error omits only the result of that work, and never reaches the app. */
const orUndefined = <T>(work: () => T): T | undefined => {
  try {
    return work()
  } catch {
    return undefined
  }
}

/**
 * False when the app's fetch returned a promise with methods of its own, such as cancel(), or no promise at all: the
 * promise that capture gives the app instead would lack them. The state that a Promise polyfill keeps on a promise
 * doesn't count.
 */
const isPlainPromise = (promise: unknown): boolean =>
  orUndefined(() => {
    for (let owner = promise as object | null; owner; owner = Object.getPrototypeOf(owner)) {
      for (const key of Reflect.ownKeys(owner)) {
        const { get, value } = Object.getOwnPropertyDescriptor(owner, key)!
        if (typeof (get ?? value) === 'function' && (owner === promise || !(key in Promise.prototype))) {
          return false
        }
      }
    }
    return typeof (promise as PromiseLike<unknown>).then === 'function'
  }) === true

const setHeaderProperty = (target: Record<string, string>, key: string, value: string): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

const appendHeaderValue = (target: Record<string, string>, key: string, value: string): void => {
  if (!key) {
    return
  }
  const hasExisting = Object.prototype.hasOwnProperty.call(target, key)
  const next = hasExisting ? `${target[key]}, ${value}` : value
  setHeaderProperty(target, key, next)
}

/**
 * Identifies React Native's `whatwg-fetch` Response without invoking `response.body` getters
 * (Expo 54/55 `FetchResponse` eagerly switches into streaming mode on `get body()`).
 */
const isWhatwgFetchResponse = (response: unknown): boolean => {
  if (!response || typeof response !== 'object') {
    return false
  }
  if ('_bodyInit' in response || '_bodyBlob' in response || '_bodyText' in response || '_bodyArrayBuffer' in response) {
    return true
  }
  if (!('body' in response)) {
    return true
  }
  const bodyDesc = Object.getOwnPropertyDescriptor(response, 'body')
  return bodyDesc !== undefined && 'value' in bodyDesc && bodyDesc.value === undefined
}

const isWhatwgFetchRejection = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') {
    return false
  }
  const err = error as { name?: unknown; message?: unknown }
  return (
    (err.name === 'TypeError' &&
      (err.message === 'Network request failed' || err.message === 'Network request timed out')) ||
    err.name === 'AbortError'
  )
}

interface StartSnapshot {
  mirrorState: PostHogSessionReplayNetworkMirrorState
  replayActivationGeneration: number | null
  stopGeneration: number | null
  lifecycleGeneration: number | null
  headersDisableGeneration: number | null
  bodyDisableGeneration: number | null
  localStopEpoch: number
  localLifecycleGeneration: number
  localHeadersDisableEpoch: number
  localBodyDisableEpoch: number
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
  carriesPayload: boolean
  enqueuedClearEpoch: number
  // Set when processing starts, and kept while it is paused.
  processing?: {
    maskCallback: PostHogSessionReplayConfig['maskCapturedNetworkRequest']
    requestCheck: BodyCheck
    responseCheck: BodyCheck
  }
}

interface XhrTrackState {
  method: string
  rawUrl: string
  requestHeaders: Record<string, string>
  urlInfo?: CleanedUrlInfo
  start?: StartSnapshot
  startTime?: number
  requestBody?: HeldRequestBody
  requestBodySize?: number
  readResponse?: () => unknown
  responseBuffer?: CapturedResponseBody
  skip?: boolean
  abortedOrErrored?: boolean
  responseBeforeAbort?: { status: number; rawHeaders: string | null }
  completed?: boolean
  claimedSyncFetch?: boolean
  fetchClaimKey?: string
  responseUrl?: string
}

/** React Native's fetch adds a `_` parameter for the cache modes 'no-store' and 'no-cache'. */
const withoutCacheBuster = (url: string): string => url.replace(/[?&]_=[^&]*/, '')

// The app's fetch wrapper can send other requests too, such as logs. One that it changes mostly keeps its path.
const hasSamePath = (xhr: XhrTrackState, { pathname }: CleanedUrlInfo): boolean => xhr.urlInfo?.pathname === pathname

const answersResponse = (xhr: XhrTrackState, urlInfo: CleanedUrlInfo, response: unknown): boolean => {
  if (!xhr.completed || xhr.abortedOrErrored) {
    return false
  }
  const url = orUndefined(() => (response as { url?: unknown }).url)
  // A response that the app's wrapper made anew has no URL.
  return url ? url === xhr.responseUrl : hasSamePath(xhr, urlInfo)
}

type EmitResponse = (
  responseBody?: CapturedBodyPayload,
  observedBytes?: number,
  incomplete?: boolean,
  endTime?: number,
  readSkipped?: boolean
) => void

/** A captured request body until its record is queued. When the copy has to go before that, `isEvicted` is set. */
interface HeldRequestBody {
  payload?: CapturedBodyPayload
  isEvicted?: boolean
  release: () => void
}

/**
 * Request bodies that were copied for requests that have not ended. Over the limit the oldest copies are dropped, and
 * their requests are recorded without a body, or not at all when a mask callback applies. The references are weak,
 * because a response that the app drops unread never ends its request here.
 */
class RequestBodyCopies {
  private readonly _copies = new Set<{ held: { deref(): HeldRequestBody | undefined }; bytes: number }>()
  private _bytes = 0

  hold(payload: CapturedBodyPayload | undefined, body: unknown): HeldRequestBody {
    const held: HeldRequestBody = { payload, release: () => undefined }
    const bytes = payload?.byteLength ?? 0
    // A string is the app's own, not a copy.
    if (bytes === 0 || typeof body === 'string') {
      return held
    }
    const copy = { held: typeof WeakRef === 'function' ? new WeakRef(held) : { deref: () => held }, bytes }
    held.release = () => {
      if (this._copies.delete(copy)) {
        this._bytes -= bytes
      }
    }
    this._copies.add(copy)
    this._bytes += bytes
    this._dropOldest(MAX_PENDING_NETWORK_BODY_BYTES)
    return held
  }

  clear(): void {
    this._dropOldest(0)
  }

  private _dropOldest(limit: number): void {
    if (this._bytes > limit) {
      // Copies that are already gone must not cost a request that still runs its body.
      for (const copy of this._copies) {
        if (!copy.held.deref()) {
          this._copies.delete(copy)
          this._bytes -= copy.bytes
        }
      }
    }
    for (const copy of this._copies) {
      if (this._bytes <= limit) {
        return
      }
      const held = copy.held.deref()
      if (held) {
        held.payload = undefined
        held.isEvicted = true
      }
      this._copies.delete(copy)
      this._bytes -= copy.bytes
    }
  }
}

const bodyBytes = (body: HeldRequestBody | undefined): number => body?.payload?.byteLength ?? 0

/** Capture state shared by a wrapped fetch response and all of its clones, so that they emit one record together. */
interface ResponseCapture {
  start: StartSnapshot
  contentType: string | undefined
  requestBody: HeldRequestBody | undefined
  emit: EmitResponse
  finalized: boolean
  liveBranches: number
  // What the app has read from `response.body`. Its own methods do not go through here.
  chunks: Uint8Array[]
  totalBytes: number
  overflowed: boolean
  copyDisabled: boolean
  hasOtherChunks: boolean
  hasArrived: boolean
  // Content-Length, unless it is known to measure compressed bytes.
  expectedBytes: number | undefined
  // Set while the app has exactly `expectedBytes`: finishes the record as complete, as of the moment they arrived.
  finishAtExpectedBytes?: () => void
  expectedBytesTimer?: ReturnType<typeof setTimeout>
}

/** Ends the capture. The app can keep its response, which must not keep the copied request body alive through `emit`. */
const finalizeCapture = (capture: ResponseCapture): EmitResponse => {
  const { emit } = capture
  capture.finalized = true
  capture.chunks = []
  capture.requestBody?.release()
  capture.requestBody = undefined
  capture.emit = () => undefined
  return emit
}

const finishResponse = (
  capture: ResponseCapture,
  body?: CapturedResponseBody,
  incomplete = false,
  endTime?: number
): void => {
  if (capture.finalized) {
    return
  }
  if (incomplete && capture.finishAtExpectedBytes) {
    capture.finishAtExpectedBytes()
    return
  }
  const emit = finalizeCapture(capture)
  if (body !== NO_ROOM) {
    emit(body?.payload, body?.byteLength, incomplete, endTime)
  }
}

/**
 * Registers one response (the original or a clone) as able to complete the shared record. A branch that is cancelled
 * or whose read fails is released: the record waits for the others. Once none is left it is incomplete, unless a
 * branch had received the whole body before it failed.
 */
const joinResponseCapture = (capture: ResponseCapture) => {
  let released = false
  capture.liveBranches += 1
  return {
    isReleased: (): boolean => released,
    release: (hasArrived = false): void => {
      if (released) {
        return
      }
      released = true
      capture.hasArrived ||= hasArrived
      capture.liveBranches -= 1
      if (capture.liveBranches === 0) {
        finishResponse(capture, undefined, !capture.hasArrived)
      }
    },
  }
}

const getTextMethod = (response: object): unknown => {
  try {
    return Reflect.get(response, 'text', response)
  } catch {
    return undefined
  }
}

/**
 * Runs the json() of a response and passes on the text that it reads with its own text(), as the one of expo/fetch
 * does. So capture neither parses nor serializes anything. A json() that reads in another way passes on no text.
 */
const callJsonWatchingText = (
  response: object,
  text: unknown,
  onText: (text: unknown) => void,
  callJson: () => unknown
): unknown => {
  // The app can have put its own text() on the response since `text` was looked up.
  if (typeof text !== 'function' || getTextMethod(response) !== text) {
    return callJson()
  }
  const watchedText = function (this: unknown, ...args: unknown[]): unknown {
    const result: unknown = text.apply(this, args)
    if (typeof (result as PromiseLike<unknown> | undefined)?.then === 'function') {
      ;(result as PromiseLike<unknown>).then(onText, () => undefined)
    } else {
      onText(result)
    }
    return result
  }
  const own = Object.getOwnPropertyDescriptor(response, 'text')
  Reflect.defineProperty(response, 'text', {
    value: watchedText,
    writable: true,
    enumerable: own?.enumerable ?? false,
    configurable: true,
  })
  try {
    return callJson()
  } finally {
    if (Object.getOwnPropertyDescriptor(response, 'text')?.value === watchedText) {
      if (own) {
        Reflect.defineProperty(response, 'text', own)
      } else {
        Reflect.deleteProperty(response, 'text')
      }
    }
  }
}

const asBytes = (value: unknown): Uint8Array | undefined => {
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  return value instanceof ArrayBuffer ? new Uint8Array(value) : undefined
}

const isByteStream = (stream: ReadableStream<Uint8Array>): boolean => {
  try {
    stream.getReader({ mode: 'byob' }).releaseLock()
    return true
  } catch {
    return false
  }
}

export type NetworkCaptureConfig = PostHogSessionReplayConfig & {
  /** The mask callback belongs to another client, which can only add redaction to what this one records. */
  isMaskOfOtherClient?: boolean
}

export interface NetworkCaptureHost {
  getHost: () => string
  getSnapshotEndpoint: () => string
  /**
   * Passive read of the current session ID; must not touch session activity or rotate the session. Undefined while no
   * request may start being recorded, because native is still in a session that ended.
   */
  getSessionId: () => string | undefined
  isOptedOut: () => boolean
  isDisabled: () => boolean
  isShutDown: () => boolean
  getConfig: () => NetworkCaptureConfig | undefined
  /** Settles when native has answered for the record. */
  emitNetworkEvent: (
    item: Record<string, unknown>,
    timestampMs: number,
    meta: PostHogCapturedNetworkEventMeta
  ) => Promise<unknown>
  nativeCallTimeoutMs: number
  logWarning: (message: string) => void
}

interface RemoteFlags {
  timing: boolean
  headers: boolean
  body: boolean
}

const readRemoteFlags = (remoteConfig: unknown): RemoteFlags => {
  const parsed = parseRemoteNetworkCaptureConfig(remoteConfig)
  return {
    timing: parsed.remoteNetworkTimingEnabled,
    headers: parsed.remoteRecordHeaders,
    body: parsed.remoteRecordBody,
  }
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
    appendHeaderValue(result, name, rawValue)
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
    appendHeaderValue(result, name, value)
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
    return utf8Length(body)
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    const serialized = body.toString()
    if (serialized.length > MAX_NETWORK_BODY_BYTES) {
      return undefined
    }
    return utf8Length(serialized)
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

interface CapturedResponseBody {
  payload?: CapturedBodyPayload
  byteLength?: number
}
// The record is over a queue limit and gets dropped. Found out before any work on its body.
const NO_ROOM: CapturedResponseBody = {}

const classifyCapturedTextBody = (text: string): CapturedResponseBody | undefined => {
  if (text.length === 0) {
    return undefined
  }
  // Every UTF-16 code unit encodes to at least 1 UTF-8 byte, so `text.length > MAX_NETWORK_BODY_BYTES`
  // guarantees the UTF-8 byte length also exceeds the cap without allocating via TextEncoder.
  if (text.length > MAX_NETWORK_BODY_BYTES) {
    return { payload: { kind: 'too-large', byteLength: 0 } }
  }
  const byteLength = utf8Length(text)
  if (byteLength === 0) {
    return undefined
  }
  if (byteLength > MAX_NETWORK_BODY_BYTES) {
    return { payload: { kind: 'too-large', byteLength: 0 }, byteLength }
  }
  return { payload: { kind: 'text', value: text, byteLength }, byteLength }
}

/** For text that the platform decoded: U+FFFD stands for bytes it could not decode, so neither text nor size is right. */
const classifyResponseText = (text: string): CapturedResponseBody | undefined =>
  text.length <= MAX_NETWORK_BODY_BYTES && text.includes('\uFFFD') ? undefined : classifyCapturedTextBody(text)

const isUnreadableRequestBody = (body: unknown): boolean => {
  if (body === null || body === undefined) {
    return false
  }
  if (typeof body === 'string') {
    return false
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return false
  }
  // FormData, Blob, ReadableStream, or RN file upload objects ({ uri }).
  return !(body instanceof ArrayBuffer || ArrayBuffer.isView(body))
}

/** React Native's Request has no `body`. Its fetch and expo/fetch send what the constructor kept in `_bodyInit`. */
const getRequestBody = (request: Request): unknown => {
  const { _bodyInit, _noBody } = request as { _bodyInit?: unknown; _noBody?: boolean }
  return request.body ?? (_noBody === true ? undefined : _bodyInit) ?? undefined
}

/** Can throw, for example when there is no memory for the copy. */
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
  if (isUnreadableRequestBody(body)) {
    return undefined
  }
  if (isUndecodedContentEncoding(headers)) {
    return undefined
  }

  // Throws when the app moved the buffer away, for example with structuredClone().
  const content = typeof body === 'string' ? body : (asBytes(body) ?? (body as URLSearchParams).toString())
  if (content.length === 0) {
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

  // Step 4: byte length check.
  if (typeof content === 'string') {
    return classifyCapturedTextBody(content)?.payload
  }
  const { byteLength } = content
  return byteLength > MAX_NETWORK_BODY_BYTES
    ? { kind: 'too-large', byteLength: 0 }
    : { kind: 'bytes', bytes: content.slice(), contentType: headers['content-type'], byteLength }
}

/**
 * Checks the host that answered after redirects, then the host that the app asked for. React Native 0.82 and 0.83 on
 * Android report the requested URL as `responseURL`, so a redirect to a denied host is not seen there.
 */
const findDeniedResponseHost = (hostname: string, getFinalUrl: () => unknown): string | undefined => {
  try {
    const finalUrl = getFinalUrl()
    const finalHostname = typeof finalUrl === 'string' ? cleanRecordedUrl(finalUrl)?.hostname : undefined
    if (finalHostname && isHostOnDenyList(finalHostname)) {
      return finalHostname
    }
  } catch {
    // Fall back to the original host.
  }
  return isHostOnDenyList(hostname) ? hostname : undefined
}

const evaluateResponseBodyPreCheck = (
  method: string,
  status: number | undefined,
  headers: Record<string, string>,
  hostname: string,
  getFinalUrl: () => unknown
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
  const deniedHost = findDeniedResponseHost(hostname, getFinalUrl)
  if (deniedHost !== undefined) {
    return { action: 'marker', payload: { kind: 'marker', value: `${deniedHost} is in deny list`, byteLength: 0 } }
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
  private _optedOut = false
  private _replayActivationGeneration: number | null = null
  private _stopGeneration: number | null = null
  private _lifecycleGeneration: number | null = null
  private _headersDisableGeneration: number | null = null
  private _bodyDisableGeneration: number | null = null
  private _remoteNetworkTimingEnabled = false
  private _remoteRecordHeaders = false
  private _remoteRecordBody = false
  private _hasRemoteConfig = false
  // What the last /config loaded in this process had off. Native loads its own /config and reports no version,
  // so its "on" can be older than this "off". Only a later loaded /config lifts it.
  private _offInConfig: RemoteFlags = { timing: false, headers: false, body: false }
  private _hasLoadedConfig = false
  // Set by setRecordingOff() alone. Native can still report a recording that the SDK is about to stop.
  private _recordingOff = false

  // Local monotonic epochs guard against bridge races when JS stops/resets/opts out synchronously.
  private _localStopEpoch = 0
  private _localLifecycleGeneration = 0
  // Android reports no disable generations, so a payload turned off and on again mid-request is only visible here.
  private _localHeadersDisableEpoch = 0
  private _localBodyDisableEpoch = 0
  private _pendingLocalLifecycleHold: { token: number; minLifecycleGen: number } | null = null

  // Bounded off-path macrotask post-copy queue. The limits are in _hasRoomFor().
  private _waitingRecords: PendingNetworkRecord[] = []
  private _waitingPayloadRecords = 0
  private _waitingBytes = 0
  // The record being processed. A large body can keep it here for several slices.
  private _inFlightRecord: PendingNetworkRecord | undefined
  private _clearEpoch = 0
  private _drainTimer: ReturnType<typeof setTimeout> | undefined
  private _hasLoggedMaskFailure = false
  private readonly _requestBodyCopies = new RequestBodyCopies()

  // Active fetch call stack with the XHRs that each fetch opened synchronously, as `whatwg-fetch` does,
  // plus per-(method, cleanUrl) counters used to deduplicate async pre-wrapped `whatwg-fetch` calls.
  private _activeFetchFrames: XhrTrackState[][] = []
  private _inFlightFetchCounts = new Map<string, number>()
  private _pendingXhrLoadedClaims = new Map<string, number>()
  private _pendingXhrFailedClaims = new Map<string, number>()
  private _xhrStates = new WeakMap<XMLHttpRequest, XhrTrackState>()
  // Blobs that a recorded XHR received during a fetch. React Native's fetch keeps the same object in its response, which
  // links the two when the app's fetch wrapper awaits and changes the URL.
  private _xhrResponseBlobs = new WeakSet<object>()

  // Original & wrapped globals for clean, non-clobbering uninstall on _shutdown().
  private _originalFetch: FetchFn | undefined
  private _wrappedFetch: PatchedFetch | undefined
  private _platformResponse: PlatformResponseMembers | undefined
  private _originalXhrOpen: typeof XMLHttpRequest.prototype.open | undefined
  private _originalXhrSetRequestHeader: typeof XMLHttpRequest.prototype.setRequestHeader | undefined
  private _originalXhrSend: typeof XMLHttpRequest.prototype.send | undefined
  private _originalXhrAbort: typeof XMLHttpRequest.prototype.abort | undefined
  private _originalXhrMembers: Partial<Record<XhrBodyMember, PropertyDescriptor>> = {}
  private _wrappedXhrOpen: typeof XMLHttpRequest.prototype.open | undefined
  private _wrappedXhrSetRequestHeader: typeof XMLHttpRequest.prototype.setRequestHeader | undefined
  private _wrappedXhrSend: typeof XMLHttpRequest.prototype.send | undefined
  private _wrappedXhrAbort: typeof XMLHttpRequest.prototype.abort | undefined
  private _patchedXhrProto: PatchedXhrProto | undefined

  constructor(host: NetworkCaptureHost) {
    this._host = host
  }

  public install(): void {
    if (this._installed) {
      return
    }
    const previousControllers = new Set<PostHogReplayNetworkCapture>()
    if (activeNetworkCaptureController && activeNetworkCaptureController !== this) {
      previousControllers.add(activeNetworkCaptureController)
    }
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
      const xhrPrev = (XMLHttpRequest.prototype as PatchedXhrProto)[XHR_PATCH_MARKER]?.controller
      if (xhrPrev && xhrPrev !== this) {
        previousControllers.add(xhrPrev)
      }
    }
    const globalFetch = (globalThis as unknown as { fetch?: PatchedFetch }).fetch
    const fetchPrev = globalFetch?.[FETCH_PATCH_MARKER]?.controller
    if (fetchPrev && fetchPrev !== this) {
      previousControllers.add(fetchPrev)
    }
    for (const prev of previousControllers) {
      prev.uninstall()
    }

    this._installed = true
    activeNetworkCaptureController = this
    this._installXhrPatch()
    this._installFetchPatch()
  }

  public uninstall(): void {
    if (!this._installed) {
      return
    }
    this._installed = false
    if (activeNetworkCaptureController === this) {
      activeNetworkCaptureController = undefined
    }
    this._inFlightFetchCounts.clear()
    this._pendingXhrLoadedClaims.clear()
    this._pendingXhrFailedClaims.clear()
    this._clearPendingQueue()
    this._uninstallFetchPatch()
    this._uninstallXhrPatch()
  }

  private _setRemoteFlags({ timing, headers, body }: RemoteFlags): void {
    const wasTiming = this._remoteNetworkTimingEnabled
    if (wasTiming && this._remoteRecordHeaders && !(timing && headers)) {
      this._localHeadersDisableEpoch += 1
    }
    if (wasTiming && this._remoteRecordBody && !(timing && body)) {
      this._localBodyDisableEpoch += 1
    }
    this._remoteNetworkTimingEnabled = timing
    this._remoteRecordHeaders = headers
    this._remoteRecordBody = body
    this._hasRemoteConfig = true
  }

  private _applyRemoteFlagsFromState(state: PostHogSessionReplayNetworkState): void {
    this._setRemoteFlags({
      timing: state.remoteNetworkTimingEnabled === true && !this._offInConfig.timing,
      headers: state.remoteRecordHeaders === true && !this._offInConfig.headers,
      body: state.remoteRecordBody === true && !this._offInConfig.body,
    })
    this._headersDisableGeneration =
      typeof state.headersDisableGeneration === 'number' ? state.headersDisableGeneration : null
    this._bodyDisableGeneration = typeof state.bodyDisableGeneration === 'number' ? state.bodyDisableGeneration : null
  }

  /** With `isStopUnanswered`, the state can be from before a stop by the app, so only its remote flags apply. */
  public applyNativeState(state: PostHogSessionReplayNetworkState, isStopUnanswered = false): void {
    const pendingLifecycle = this._pendingLocalLifecycleHold
    if (pendingLifecycle !== null) {
      if (state.lifecycleGeneration >= pendingLifecycle.minLifecycleGen) {
        this._pendingLocalLifecycleHold = null
      } else {
        this._applyRemoteFlagsFromState(state)
        return
      }
    }

    if (isStopUnanswered) {
      this._applyRemoteFlagsFromState(state)
      return
    }

    const wasActive = this._replayActive
    const prevStopGen = this._stopGeneration
    const prevLifecycleGen = this._lifecycleGeneration

    this._optedOut = state.optedOut === true
    this._replayActive = state.replayActive === true && !this._recordingOff
    this._explicitlyStopped = state.explicitlyStopped === true
    this._replayActivationGeneration = state.replayActivationGeneration
    this._stopGeneration = state.stopGeneration
    this._lifecycleGeneration = state.lifecycleGeneration
    this._applyRemoteFlagsFromState(state)
    this._mirrorState = this._replayActive ? 'active' : 'known-inactive'

    const stoppedOrInvalidated =
      (wasActive && !this._replayActive) ||
      this._explicitlyStopped ||
      this._optedOut ||
      (prevStopGen === null && state.stopGeneration > 0) ||
      (prevStopGen !== null && state.stopGeneration > prevStopGen) ||
      (prevLifecycleGen === null && state.lifecycleGeneration > 0) ||
      (prevLifecycleGen !== null && state.lifecycleGeneration !== prevLifecycleGen)
    if (stoppedOrInvalidated) {
      this._clearPendingQueue()
    }
  }

  /**
   * Sets the starting flags from a stored `/config`. It can be older than anything native or a loaded `/config`
   * reports, so it never replaces their flags and native can still turn them on.
   */
  public applyCachedRemoteConfig(remoteConfig: unknown): void {
    if (!this._hasRemoteConfig) {
      this._setRemoteFlags(readRemoteFlags(remoteConfig))
    }
  }

  /** Updates the remote flags from a `/config` response that was loaded in this process, never from `/flags`. */
  public applyRemoteConfig(remoteConfig: unknown): void {
    const flags = readRemoteFlags(remoteConfig)
    this._offInConfig = {
      timing: !flags.timing,
      headers: !flags.headers,
      body: !flags.body,
    }
    this._hasLoadedConfig = true
    this._setRemoteFlags(flags)
  }

  /** The project's recording switch. Once it is on again, the next native state decides. */
  public setRecordingOff(off: boolean): void {
    this._recordingOff = off
    if (off) {
      this.onRemoteSessionRecordingDisabled()
    }
  }

  public onRemoteSessionRecordingDisabled(): void {
    this._replayActive = false
    this._mirrorState = 'known-inactive'
    this._localStopEpoch += 1
    this._clearPendingQueue()
  }

  /** Synchronous mirror update when the app calls `stopSessionRecording()`. */
  public onExplicitStop(): void {
    this._replayActive = false
    this._explicitlyStopped = true
    this._mirrorState = 'known-inactive'
    this._localStopEpoch += 1
    this._clearPendingQueue()
  }

  /** Synchronous mirror update when the app calls `startSessionRecording()`. */
  public onExplicitStart(): void {
    this._explicitlyStopped = false
  }

  /** Reconciles the local mirror when a stop failed and native state could not be re-fetched. */
  public reconcileAfterFailedStop(): void {
    if (!this._explicitlyStopped || this._pendingLocalLifecycleHold !== null || this._optedOut) {
      return
    }
    this._explicitlyStopped = false
    this._replayActive = false
    this._mirrorState = this._recordingOff ? 'known-inactive' : 'unknown'
  }

  public onReset(): number {
    this._replayActive = false
    if (this._mirrorState === 'active') {
      this._mirrorState = 'known-inactive'
    }
    this._localLifecycleGeneration += 1
    this._localStopEpoch += 1
    this._pendingLocalLifecycleHold = {
      token: this._localLifecycleGeneration,
      minLifecycleGen: this._lifecycleGeneration === null ? Number.POSITIVE_INFINITY : this._lifecycleGeneration + 1,
    }
    this._clearPendingQueue()
    return this._localLifecycleGeneration
  }

  public onOptOut(): number {
    this._optedOut = true
    this._replayActive = false
    this._mirrorState = 'known-inactive'
    this._localLifecycleGeneration += 1
    this._localStopEpoch += 1
    this._pendingLocalLifecycleHold = {
      token: this._localLifecycleGeneration,
      minLifecycleGen: this._lifecycleGeneration === null ? Number.POSITIVE_INFINITY : this._lifecycleGeneration + 1,
    }
    this._clearPendingQueue()
    return this._localLifecycleGeneration
  }

  public clearPendingLocalLifecycle(token: number): void {
    if (this._pendingLocalLifecycleHold?.token === token) {
      this._pendingLocalLifecycleHold = null
    }
  }

  public onOptIn(wasOptedOut: boolean): void {
    if (wasOptedOut) {
      this._optedOut = false
      this._localLifecycleGeneration += 1
    }
  }

  /** Drops queued records and requests in flight, which the next settings or mask callback must not see. */
  public onSettingsChange(): void {
    this._localLifecycleGeneration += 1
    this._clearPendingQueue()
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
    optedOut: boolean
    replayActivationGeneration: number | null
    stopGeneration: number | null
    lifecycleGeneration: number | null
    headersDisableGeneration: number | null
    bodyDisableGeneration: number | null
    remoteNetworkTimingEnabled: boolean
    remoteRecordHeaders: boolean
    remoteRecordBody: boolean
  } {
    return {
      mirrorState: this._mirrorState,
      replayActive: this._replayActive,
      explicitlyStopped: this._explicitlyStopped,
      optedOut: this._optedOut,
      replayActivationGeneration: this._replayActivationGeneration,
      stopGeneration: this._stopGeneration,
      lifecycleGeneration: this._lifecycleGeneration,
      headersDisableGeneration: this._headersDisableGeneration,
      bodyDisableGeneration: this._bodyDisableGeneration,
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
    if (this._host.isShutDown() || this._host.isDisabled() || this._host.isOptedOut() || this._optedOut) {
      return null
    }
    if (!this._isLocalTimingEnabled()) {
      return null
    }
    // When mirror is known-inactive and explicitly stopped, drop at start without copying.
    if (this._explicitlyStopped) {
      return null
    }
    const sessionId = this._host.getSessionId()
    if (sessionId === undefined) {
      return null
    }

    const mirrorState = this._mirrorState
    // Only capture headers/bodies when mirror is confirmed active AND timing + respective flag are true.
    // posthog-android uploads what it buffered before its first live /config with the payloads, also when that config
    // turned them off. So on Android the flags of a cached /config, which native reports too, are not enough.
    const canCapturePayloads =
      mirrorState === 'active' &&
      this._remoteNetworkTimingEnabled &&
      (this._hasLoadedConfig || getPlatformOS() !== 'android')
    const captureHeadersAtStart = canCapturePayloads && this._isLocalHeadersEnabled() && this._remoteRecordHeaders
    const captureBodiesAtStart = canCapturePayloads && this._isLocalBodiesEnabled() && this._remoteRecordBody

    return {
      mirrorState,
      replayActivationGeneration: mirrorState === 'unknown' ? null : this._replayActivationGeneration,
      stopGeneration: mirrorState === 'unknown' ? null : this._stopGeneration,
      lifecycleGeneration: mirrorState === 'unknown' ? null : this._lifecycleGeneration,
      headersDisableGeneration: mirrorState === 'unknown' ? null : this._headersDisableGeneration,
      bodyDisableGeneration: mirrorState === 'unknown' ? null : this._bodyDisableGeneration,
      localStopEpoch: this._localStopEpoch,
      localLifecycleGeneration: this._localLifecycleGeneration,
      localHeadersDisableEpoch: this._localHeadersDisableEpoch,
      localBodyDisableEpoch: this._localBodyDisableEpoch,
      sessionId,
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
    if (
      (inFlightOwnRequests.size > 0 && inFlightOwnRequests.has(ownRequestKey(urlInfo))) ||
      isOwnIngestionRequest(urlInfo, this._host.getHost(), this._host.getSnapshotEndpoint())
    ) {
      return null
    }
    return urlInfo
  }

  private _isStartValidForProcessing(start: StartSnapshot): boolean {
    if (this._host.isShutDown() || this._host.isDisabled() || this._host.isOptedOut() || this._optedOut) {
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
      if ((this._stopGeneration ?? 0) > 0 || (this._lifecycleGeneration ?? 0) > 0) {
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
    return !this._bodyDisabledSince(start) && this._isLocalBodiesEnabled() && this._remoteRecordBody
  }

  private _headersDisabledSince(start: StartSnapshot): boolean {
    return (
      this._localHeadersDisableEpoch !== start.localHeadersDisableEpoch ||
      (start.headersDisableGeneration !== null &&
        this._headersDisableGeneration !== null &&
        this._headersDisableGeneration !== start.headersDisableGeneration)
    )
  }

  private _bodyDisabledSince(start: StartSnapshot): boolean {
    return (
      this._localBodyDisableEpoch !== start.localBodyDisableEpoch ||
      (start.bodyDisableGeneration !== null &&
        this._bodyDisableGeneration !== null &&
        this._bodyDisableGeneration !== start.bodyDisableGeneration)
    )
  }

  private _resolvedPayloadGates(start: StartSnapshot): { headers: boolean; bodies: boolean } {
    if (start.mirrorState !== 'active' || this._mirrorState !== 'active') {
      return { headers: false, bodies: false }
    }
    return {
      headers:
        start.captureHeadersAtStart &&
        !this._headersDisabledSince(start) &&
        this._isLocalHeadersEnabled() &&
        this._remoteRecordHeaders,
      bodies:
        start.captureBodiesAtStart &&
        !this._bodyDisabledSince(start) &&
        this._isLocalBodiesEnabled() &&
        this._remoteRecordBody,
    }
  }

  // MARK: - Bounded off-path macrotask queue

  private _hasPayloadRoom(bytes: number, otherRecords = 0): boolean {
    expireHeldBodies(this._host.nativeCallTimeoutMs)
    const inFlightRecords = this._inFlightRecord?.carriesPayload ? 1 : 0
    const usedRecords = inFlightRecords + this._waitingPayloadRecords + otherRecords
    const freeBytes =
      MAX_PENDING_NETWORK_BODY_BYTES - (this._inFlightRecord?.copiedBodyBytes ?? 0) - this._waitingBytes - heldBodyBytes
    // A mask callback can return larger bodies than it got, so the budget can be overdrawn. Zero bytes still fit then.
    return usedRecords < MAX_PENDING_NETWORK_RECORDS && (bytes === 0 || bytes <= freeBytes)
  }

  /**
   * Runs `copy` only when its result can be kept, and returns undefined when it fails. `size` is the least number of
   * bytes that the body has.
   */
  private _copyIfRoom(
    start: StartSnapshot,
    requestBytes: number,
    size: number,
    copy: () => CapturedResponseBody | undefined
  ): CapturedResponseBody | undefined {
    if (size === 0 || !this._canStillCopyBody(start)) {
      return undefined
    }
    const copiedBytes = size > MAX_NETWORK_BODY_BYTES ? 0 : size
    return this._hasPayloadRoom(requestBytes + copiedBytes) ? orUndefined(copy) : NO_ROOM
  }

  /**
   * Drops a record that is over a limit. With `readSkipped` the response body is already left out because too much
   * was being read, so the request body goes as well when it does not fit, and the rest of the record is kept.
   * A mask callback can filter by body, so it never gets a record that lost one to a limit: that is dropped too.
   */
  private _enqueueRecord(
    record: Omit<PendingNetworkRecord, 'carriesPayload' | 'enqueuedClearEpoch' | 'processing'>,
    readSkipped = false,
    isRequestBodyEvicted = false
  ): void {
    if (!this._isStartValidForProcessing(record.start)) {
      return
    }
    const hasMaskCallback = typeof this._host.getConfig()?.maskCapturedNetworkRequest === 'function'
    if (hasMaskCallback && (readSkipped || isRequestBodyEvicted)) {
      return
    }
    const kept =
      readSkipped && !this._hasPayloadRoom(record.copiedBodyBytes)
        ? { ...record, requestBody: undefined, copiedBodyBytes: 0 }
        : record
    const carriesPayload =
      kept.requestBody !== undefined ||
      kept.responseBody !== undefined ||
      this._resolvedPayloadGates(kept.start).headers ||
      hasMaskCallback
    const hasRoom = carriesPayload
      ? this._hasPayloadRoom(kept.copiedBodyBytes)
      : this._waitingRecords.length - this._waitingPayloadRecords < MAX_PENDING_NETWORK_TIMING_RECORDS
    if (!hasRoom) {
      return
    }

    this._waitingRecords.push({
      ...kept,
      carriesPayload,
      enqueuedClearEpoch: this._clearEpoch,
    })
    this._waitingPayloadRecords += carriesPayload ? 1 : 0
    this._waitingBytes += kept.copiedBodyBytes

    this._scheduleDrain()
  }

  private _scheduleDrain(): void {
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
    this._inFlightRecord = undefined
    this._waitingRecords = []
    this._waitingPayloadRecords = 0
    this._waitingBytes = 0
    this._requestBodyCopies.clear()
    if (this._drainTimer !== undefined) {
      clearTimeout(this._drainTimer)
      this._drainTimer = undefined
    }
  }

  private _drainQueue(): void {
    const sliceStart = Date.now()
    while (this._inFlightRecord || this._waitingRecords.length > 0) {
      const record = this._inFlightRecord ?? this._takeWaitingRecord()
      let isDone = true
      try {
        isDone = this._checkBodies(record)
        if (isDone) {
          this._processPendingRecord(record)
        }
      } catch {
        // Drop the failing record so a per-record error never escapes into the host app or stalls the queue.
      }
      if (isDone) {
        this._inFlightRecord = undefined
      }
      const elapsed = Date.now() - sliceStart
      // A negative value means the wall clock moved back, so the time spent is unknown.
      if ((!isDone || this._waitingRecords.length > 0) && (elapsed < 0 || elapsed >= DRAIN_TIME_BUDGET_MS)) {
        this._scheduleDrain()
        return
      }
    }
  }

  private _takeWaitingRecord(): PendingNetworkRecord {
    const next = this._waitingRecords.shift()!
    this._waitingPayloadRecords -= next.carriesPayload ? 1 : 0
    this._waitingBytes -= next.copiedBodyBytes
    this._inFlightRecord = next
    return next
  }

  private _getProcessing(record: PendingNetworkRecord): NonNullable<PendingNetworkRecord['processing']> {
    if (!record.processing) {
      const { maskCapturedNetworkRequest: maskCallback, isMaskOfOtherClient } = this._host.getConfig() ?? {}
      // Only the callback of the client that records replaces the default body scrubber.
      const useScrubber = typeof maskCallback !== 'function' || isMaskOfOtherClient === true
      record.processing = {
        maskCallback,
        requestCheck: new BodyCheck(record.requestBody, 'Request', useScrubber),
        responseCheck: new BodyCheck(record.responseBody, 'Response', useScrubber),
      }
    }
    return record.processing
  }

  /** Checks the next part of the bodies. Returns true once none is left, or when the record needs no bodies. */
  private _checkBodies(record: PendingNetworkRecord): boolean {
    if (!this._isStartValidForProcessing(record.start) || !this._resolvedPayloadGates(record.start).bodies) {
      return true
    }
    const processing = this._getProcessing(record)
    const step = (name: 'requestCheck' | 'responseCheck'): boolean => {
      try {
        return processing[name].step()
      } catch {
        // Its text can still be unscrubbed, so this body is left out.
        processing[name] = new BodyCheck(undefined, 'Request', false)
        return true
      }
    }
    return step('requestCheck') && step('responseCheck')
  }

  private _processPendingRecord(record: PendingNetworkRecord): void {
    if (record.enqueuedClearEpoch !== this._clearEpoch) {
      return
    }
    if (!this._isStartValidForProcessing(record.start)) {
      return
    }

    const preGates = this._resolvedPayloadGates(record.start)
    const { maskCallback, requestCheck, responseCheck } = this._getProcessing(record)

    const requestHeaders = preGates.headers ? redactHeaders(record.rawRequestHeaders) : undefined
    const responseHeaders = preGates.headers ? redactHeaders(record.rawResponseHeaders) : undefined

    const requestBody = preGates.bodies ? requestCheck.result : undefined
    const responseBody = preGates.bodies ? responseCheck.result : undefined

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
          setHeaderProperty(cleaned, k, v)
          count++
        }
      }
      return count > 0 ? cleaned : undefined
    }

    // Only a body that the scrubber or the callback changed needs measuring again.
    const wireBytes = (body: string, copied: string | undefined, copy: CapturedBodyPayload | undefined): number =>
      copy && body === copied ? copy.byteLength : utf8Length(body)

    let wireItem: Record<string, unknown>
    let timestampMs = record.timestamp
    let wireBodyBytes = 0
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

      const { timestamp } = requestObj
      if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
        timestampMs = timestamp
      }

      wireItem = {
        name: requestObj.url,
        method: requestObj.method ?? record.method,
        timestamp: timestampMs,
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
        wireBodyBytes += wireBytes(finalRequestBody, requestCheck.unscrubbed, record.requestBody)
      }
      if (finalResponseBody !== undefined) {
        wireItem['responseBody'] = finalResponseBody
        wireBodyBytes += wireBytes(finalResponseBody, responseCheck.unscrubbed, record.responseBody)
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
      startHeadersDisableGeneration: record.start.headersDisableGeneration,
      startBodyDisableGeneration: record.start.bodyDisableGeneration,
      sessionId: record.start.sessionId || null,
    }

    const answer = this._host.emitNetworkEvent(wireItem, timestampMs, meta)
    if (wireBodyBytes === 0) {
      answer.catch(() => {})
      return
    }
    const release = holdBody(wireBodyBytes, false)
    answer.then(release, release)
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
    const proto = XMLHttpRequest.prototype as PatchedXhrProto
    this._patchedXhrProto = proto
    this._originalXhrOpen = proto.open
    this._originalXhrSetRequestHeader = proto.setRequestHeader
    this._originalXhrSend = proto.send
    this._originalXhrAbort = proto.abort
    this._originalXhrMembers = {
      responseText: findDescriptors(proto, 'responseText')[0],
      response: findDescriptors(proto, 'response')[0],
    }

    const self = this
    const origOpen = this._originalXhrOpen
    const origSetHeader = this._originalXhrSetRequestHeader
    const origSend = this._originalXhrSend
    const origAbort = this._originalXhrAbort

    const wrappedOpen = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]) {
      if (self._installed && captureBypassDepth === 0) {
        try {
          // If called synchronously inside globalThis.fetch (e.g. React Native's whatwg-fetch),
          // link it to that fetch so the fetch wrapper does not record a duplicate.
          const currentFetch = self._activeFetchFrames[self._activeFetchFrames.length - 1]
          const state: XhrTrackState = {
            method: String(method || 'GET').toUpperCase(),
            rawUrl: String(url),
            requestHeaders: {},
            claimedSyncFetch: currentFetch !== undefined,
          }
          self._xhrStates.set(this, state)
          currentFetch?.push(state)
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
            if (lower) {
              appendHeaderValue(state.requestHeaders, lower, String(value))
            }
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
            const start = urlInfo ? self._captureStartSnapshot() : null
            if (!urlInfo || !start) {
              state.skip = true
            } else {
              if (!state.claimedSyncFetch) {
                const key = `${state.method}\0${urlInfo.cleanUrl}`
                if ((self._inFlightFetchCounts.get(key) ?? 0) > 0) {
                  state.fetchClaimKey = key
                }
              }
              state.urlInfo = urlInfo
              state.start = start
              state.startTime = Date.now()
              state.requestBodySize = orUndefined(() => measureRequestBodyBytes(body))
              if (start.captureBodiesAtStart) {
                state.requestBody = self._requestBodyCopies.hold(
                  orUndefined(() => captureRequestBody(body, state.method, state.requestHeaders, urlInfo.hostname)),
                  body
                )
                if (this.responseType === 'arraybuffer') {
                  self._watchXhrBuffer(this, state)
                }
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

    // abort() clears the response before it dispatches any event. A 'readystatechange' listener would see it in time,
    // but it makes React Native deliver the response of every request in small parts.
    const wrappedAbort = function (this: XMLHttpRequest): void {
      if (self._installed) {
        try {
          const state = self._xhrStates.get(this)
          if (state?.start && !state.completed && this.status > 0) {
            state.responseBeforeAbort = { status: this.status, rawHeaders: this.getAllResponseHeaders() }
          }
        } catch {
          // Never interfere with the app's XHR.abort call.
        }
      }
      return origAbort!.call(this)
    }

    this._wrappedXhrOpen = wrappedOpen
    this._wrappedXhrSetRequestHeader = wrappedSetHeader
    this._wrappedXhrSend = wrappedSend
    proto.open = wrappedOpen
    proto.setRequestHeader = wrappedSetHeader
    proto.send = wrappedSend
    if (typeof origAbort === 'function') {
      this._wrappedXhrAbort = wrappedAbort
      proto.abort = wrappedAbort
    }

    Object.defineProperty(proto, XHR_PATCH_MARKER, {
      value: { controller: this },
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
    if (this._originalXhrAbort && proto.abort === this._wrappedXhrAbort) {
      proto.abort = this._originalXhrAbort
    }
    if (proto[XHR_PATCH_MARKER]?.controller === this) {
      try {
        delete proto[XHR_PATCH_MARKER]
      } catch {
        // Ignore if non-configurable.
      }
    }
    this._patchedXhrProto = undefined
    this._originalXhrOpen = undefined
    this._originalXhrSetRequestHeader = undefined
    this._originalXhrSend = undefined
    this._originalXhrAbort = undefined
    this._originalXhrMembers = {}
    this._wrappedXhrOpen = undefined
    this._wrappedXhrSetRequestHeader = undefined
    this._wrappedXhrSend = undefined
    this._wrappedXhrAbort = undefined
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
      if (state.readResponse && Object.getOwnPropertyDescriptor(xhr, 'response')?.get === state.readResponse) {
        Reflect.deleteProperty(xhr, 'response')
      }
      if (
        !this._installed ||
        state.completed ||
        state.skip ||
        !state.urlInfo ||
        !state.start ||
        state.startTime === undefined
      ) {
        return
      }
      state.completed = true
      try {
        this._finalizeXhr(xhr, state)
      } catch {
        // Never throw into the app's XHR callbacks.
      }
      // The app can keep the XHR, which must not keep the copy alive.
      state.responseBuffer = undefined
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
    const requestBody = state.requestBody?.payload
    const isRequestBodyEvicted = state.requestBody?.isEvicted
    state.requestBody?.release()
    state.requestBody = undefined

    const liveStatus = typeof xhr.status === 'number' && xhr.status > 0 ? xhr.status : undefined
    const incomplete = state.abortedOrErrored === true || liveStatus === undefined
    state.responseUrl = xhr.responseURL
    const beforeAbort = liveStatus === undefined ? state.responseBeforeAbort : undefined
    const statusCode = liveStatus ?? beforeAbort?.status

    if (state.fetchClaimKey) {
      const inFlight = this._inFlightFetchCounts.get(state.fetchClaimKey) ?? 0
      if (inFlight > 0) {
        const claimsMap = incomplete ? this._pendingXhrFailedClaims : this._pendingXhrLoadedClaims
        const current = claimsMap.get(state.fetchClaimKey) ?? 0
        if (current < inFlight) {
          claimsMap.set(state.fetchClaimKey, current + 1)
        }
      }
    }

    if (!incomplete && this._inFlightFetchCounts.size > 0) {
      this._rememberXhrBlob(xhr)
    }

    const rawResponseHeaders =
      statusCode !== undefined && typeof xhr.getAllResponseHeaders === 'function'
        ? parseRawResponseHeaders(beforeAbort ? beforeAbort.rawHeaders : xhr.getAllResponseHeaders())
        : undefined

    const enqueueXhr = (
      responseBody: CapturedBodyPayload | undefined,
      responseBodyByteCount: number | undefined,
      readSkipped?: boolean
    ): void => {
      const transferSize = this._computeTransferSize(
        state.method,
        statusCode,
        incomplete,
        state.requestBodySize,
        rawResponseHeaders,
        responseBodyByteCount
      )

      const copiedBodyBytes = (requestBody?.byteLength ?? 0) + (responseBody?.byteLength ?? 0)

      const record = {
        start,
        urlInfo,
        method: state.method,
        statusCode,
        timestamp: startTime,
        duration,
        transferSize,
        rawRequestHeaders: state.requestHeaders,
        rawResponseHeaders,
        requestBody,
        responseBody,
        copiedBodyBytes,
      }
      this._enqueueRecord(record, readSkipped, isRequestBodyEvicted)
    }

    if (incomplete || statusCode === undefined || !rawResponseHeaders || !this._canStillCopyBody(start)) {
      enqueueXhr(undefined, undefined)
      return
    }
    const preCheck = evaluateResponseBodyPreCheck(
      state.method,
      statusCode,
      rawResponseHeaders,
      urlInfo.hostname,
      () => xhr.responseURL
    )
    if (preCheck.action !== 'copy') {
      enqueueXhr(preCheck.action === 'marker' ? preCheck.payload : undefined, undefined)
      return
    }

    const requestBytes = requestBody?.byteLength ?? 0
    const responseType = xhr.responseType ?? ''
    let body: CapturedResponseBody | undefined
    try {
      // Never touch xhr.responseText for 'blob', 'arraybuffer' or 'document' (InvalidStateError).
      if (responseType === '' || responseType === 'text') {
        const text = this._readXhrMember(xhr, state, 'responseText')
        if (typeof text === 'string') {
          body = this._copyIfRoom(start, requestBytes, text.length, () => classifyResponseText(text))
        }
      } else if (responseType === 'arraybuffer') {
        if (!this._isReplacedXhrMember(xhr, state, 'response')) {
          state.readResponse?.()
        }
        body = state.responseBuffer
      } else if (responseType === 'blob') {
        // React Native's whatwg-fetch uses this response type.
        const blob = this._readXhrMember(xhr, state, 'response')
        this._readBlob(blob, rawResponseHeaders['content-type'], start, requestBytes, enqueueXhr)
        return
      }
      // No body for 'json': its text is not available, and an app handler can already have changed the parsed value.
    } catch {
      // Omit failed response body read without failing the request record.
    }
    if (body !== NO_ROOM) {
      enqueueXhr(body?.payload, body?.byteLength)
    }
  }

  /**
   * True when app code put its own member over the one of the platform, on the request, in a subclass or on the
   * prototype. That one can give decrypted data. The getter of _watchXhrBuffer() does not count.
   */
  private _isReplacedXhrMember(xhr: XMLHttpRequest, state: XhrTrackState, member: XhrBodyMember): boolean {
    const found = findDescriptors(xhr, member).filter(({ get }) => !get || get !== state.readResponse)
    // A polyfill can keep it as a plain field, with nothing on the prototype.
    return found.length > 1 || (found.length === 1 && found[0].get !== this._originalXhrMembers[member]?.get)
  }

  private _readXhrMember(xhr: XMLHttpRequest, state: XhrTrackState, member: XhrBodyMember): unknown {
    if (this._isReplacedXhrMember(xhr, state, member)) {
      return undefined
    }
    // Not through the request itself, which can be a Proxy.
    const get = this._originalXhrMembers[member]?.get
    return get ? get.call(xhr) : xhr[member]
  }

  /**
   * Copies the buffer when it is first read. React Native gives every reader the same one, and an app handler that runs
   * before 'loadend' can decrypt it in place.
   */
  private _watchXhrBuffer(xhr: XMLHttpRequest, state: XhrTrackState): void {
    if (Object.prototype.hasOwnProperty.call(xhr, 'response') || this._isReplacedXhrMember(xhr, state, 'response')) {
      return
    }
    const readResponse = (): unknown => {
      const value: unknown = Reflect.get(Object.getPrototypeOf(xhr), 'response', xhr)
      if (this._installed && !state.responseBuffer && value instanceof ArrayBuffer) {
        state.responseBuffer = this._copyXhrBuffer(xhr, state, value) ?? {}
      }
      return value
    }
    if (Reflect.defineProperty(xhr, 'response', { get: readResponse, configurable: true })) {
      state.readResponse = readResponse
    }
  }

  private _copyXhrBuffer(
    xhr: XMLHttpRequest,
    state: XhrTrackState,
    buffer: ArrayBuffer
  ): CapturedResponseBody | undefined {
    const { method, urlInfo, start, requestBody } = state
    try {
      if (this._isReplacedXhrMember(xhr, state, 'response')) {
        return undefined
      }
      const headers = parseRawResponseHeaders(xhr.getAllResponseHeaders())
      const preCheck = evaluateResponseBodyPreCheck(
        method,
        xhr.status,
        headers,
        urlInfo!.hostname,
        () => xhr.responseURL
      )
      return preCheck.action === 'copy'
        ? this._classifyBytes(start!, headers['content-type'], bodyBytes(requestBody), new Uint8Array(buffer))
        : undefined
    } catch {
      // The app already has its response; the request is recorded without this body.
      return undefined
    }
  }

  private _rememberXhrBlob(xhr: XMLHttpRequest): void {
    try {
      if (xhr.responseType === 'blob' && xhr.response) {
        this._xhrResponseBlobs.add(xhr.response)
      }
    } catch {
      // Without the link the request can be recorded twice, which is better than not at all.
    }
  }

  /** True once for each XHR, so a response that the app's fetch wrapper caches does not hide a later fetch. */
  private _claimXhrBlob(response: unknown): boolean {
    try {
      return this._xhrResponseBlobs.delete((response as { _bodyInit?: object })._bodyInit!)
    } catch {
      return false
    }
  }

  /** Reads a blob that the app received, off-path via FileReader. Calls `done` once. */
  private _readBlob(
    blob: unknown,
    contentType: string | undefined,
    start: StartSnapshot,
    requestBytes: number,
    done: (payload: CapturedBodyPayload | undefined, byteLength: number | undefined, readSkipped?: boolean) => void
  ): void {
    // Kept from before the read: React Native clears the size of a blob that the app closes.
    const size = orUndefined(() => (blob as { size?: unknown } | null | undefined)?.size)
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
      done(undefined, undefined)
      return
    }
    if (typeof Blob !== 'function' || !(blob instanceof Blob) || size === 0) {
      done(undefined, size)
      return
    }
    if (blob.type && isExcludedBodyContentType(blob.type, true)) {
      done(undefined, size)
      return
    }
    if (size > MAX_NETWORK_BODY_BYTES) {
      done({ kind: 'too-large', byteLength: 0 }, size)
      return
    }
    const readBytes = size + requestBytes
    if (typeof FileReader !== 'function') {
      done(undefined, size)
      return
    }
    if (!this._hasPayloadRoom(readBytes, runningBlobReads)) {
      done(undefined, size, true)
      return
    }

    const releaseRead = holdBody(readBytes, true)
    let settled = false
    const finish = (body?: CapturedResponseBody): void => {
      if (settled) {
        return
      }
      settled = true
      releaseRead()
      if (!this._installed) {
        return
      }
      try {
        done(body?.payload, body?.byteLength ?? size)
      } catch {
        // Never throw uncaught from async FileReader callbacks into the host app.
      }
    }
    const read = (encoding?: string): void => {
      const fail = (): void => {
        if (encoding) {
          // The runtime may not know this charset.
          read()
        } else {
          finish()
        }
      }
      try {
        const reader = new FileReader()
        reader.onload = () => {
          const text = reader.result
          finish(
            typeof text === 'string' && this._canStillCopyBody(start)
              ? orUndefined(() => classifyResponseText(text))
              : undefined
          )
        }
        reader.onerror = fail
        reader.onabort = () => finish()
        reader.readAsText(blob, encoding)
      } catch {
        fail()
      }
    }
    const charset = extractCharset(contentType || blob.type)
    read(charset === 'utf-8' || charset === 'utf8' ? undefined : charset)
  }

  // MARK: - globalThis.fetch patching (composes with patchFetchForTracingHeaders, captures expo/fetch)

  private _installFetchPatch(): void {
    const globalAny = globalThis as unknown as { fetch?: PatchedFetch }
    const currentFetch = globalAny.fetch
    if (typeof currentFetch !== 'function') {
      return
    }

    this._originalFetch = currentFetch
    this._platformResponse = orUndefined(() => new PlatformResponseMembers())
    const self = this

    const wrappedFetch: PatchedFetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      if (!self._installed || captureBypassDepth > 0) {
        return currentFetch.call(globalThis, input, init)
      }

      const frameXhrs: XhrTrackState[] = []
      self._activeFetchFrames.push(frameXhrs)

      const startTime = Date.now()
      let rawUrl = ''
      let method = 'GET'
      let requestHeaders: Record<string, string> = {}
      let requestBodyRaw: unknown = undefined
      let isUsedRequest = false

      try {
        if (typeof input === 'string') {
          rawUrl = input
        } else if (typeof URL !== 'undefined' && input instanceof URL) {
          rawUrl = input.toString()
        } else if (typeof Request !== 'undefined' && input instanceof Request) {
          rawUrl = input.url
          method = input.method || 'GET'
          requestHeaders = normalizeHeaderMap(input.headers)
          requestBodyRaw = getRequestBody(input)
          isUsedRequest = input.bodyUsed === true
        } else if (input && typeof input === 'object' && typeof (input as { url?: unknown }).url === 'string') {
          rawUrl = (input as { url: string }).url
          if (typeof (input as { method?: unknown }).method === 'string') {
            method = (input as { method: string }).method
          }
          if ((input as { headers?: unknown }).headers) {
            requestHeaders = normalizeHeaderMap((input as { headers: unknown }).headers)
          }
          if ((input as { body?: unknown }).body != null) {
            requestBodyRaw = (input as { body: unknown }).body
          }
        }
        if (init?.method) {
          method = init.method
        }
        method = String(method || 'GET').toUpperCase()
        if (init?.headers) {
          requestHeaders = normalizeHeaderMap(init.headers)
        }
        if (init && init.body != null) {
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
      if (!isPlainPromise(fetchPromise)) {
        return fetchPromise
      }

      let urlInfo: CleanedUrlInfo | null = null
      let start: StartSnapshot | null = null
      let capturedReqBody: HeldRequestBody | undefined
      let requestBodySize: number | undefined

      try {
        urlInfo = self._shouldCaptureRequestUrl(rawUrl, requestHeaders)
        const sentUrl = urlInfo && withoutCacheBuster(urlInfo.cleanUrl)
        // If the underlying fetch implementation synchronously sent this request as an XMLHttpRequest
        // (React Native's `whatwg-fetch`), XHR already captured it — return untouched.
        if (
          frameXhrs.some(
            (xhr) => xhr.start && xhr.method === method && withoutCacheBuster(xhr.urlInfo!.cleanUrl) === sentUrl
          )
        ) {
          return fetchPromise
        }

        // Non-XHR fetch (e.g. `expo/fetch`, custom fetch): capture here.
        start = urlInfo ? self._captureStartSnapshot() : null
        if (urlInfo && start) {
          requestBodySize = orUndefined(() => measureRequestBodyBytes(requestBodyRaw))
          if (start.captureBodiesAtStart) {
            const { hostname } = urlInfo
            capturedReqBody = self._requestBodyCopies.hold(
              orUndefined(() => captureRequestBody(requestBodyRaw, method, requestHeaders, hostname)),
              requestBodyRaw
            )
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
      const fetchKey = `${method}\0${capturedUrlInfo.cleanUrl}`
      self._inFlightFetchCounts.set(fetchKey, (self._inFlightFetchCounts.get(fetchKey) ?? 0) + 1)

      const releaseInFlightAndTryClaim = (claimsMap: Map<string, number>, matchesWhatwg: boolean): boolean => {
        const remaining = (self._inFlightFetchCounts.get(fetchKey) ?? 0) - 1
        let claimed = false
        if (matchesWhatwg) {
          const pendingClaims = claimsMap.get(fetchKey) ?? 0
          if (pendingClaims > 0) {
            claimed = true
            if (pendingClaims <= 1) {
              claimsMap.delete(fetchKey)
            } else {
              claimsMap.set(fetchKey, pendingClaims - 1)
            }
          }
        }
        if (remaining <= 0) {
          self._inFlightFetchCounts.delete(fetchKey)
          self._pendingXhrLoadedClaims.delete(fetchKey)
          self._pendingXhrFailedClaims.delete(fetchKey)
        } else {
          self._inFlightFetchCounts.set(fetchKey, remaining)
        }
        return claimed
      }

      return fetchPromise.then(
        (response) => {
          const isWhatwg = isWhatwgFetchResponse(response)
          const isFrameXhr = isWhatwg && frameXhrs.some((xhr) => answersResponse(xhr, capturedUrlInfo, response))
          const claimed = releaseInFlightAndTryClaim(self._pendingXhrLoadedClaims, isWhatwg && !isFrameXhr)
          const isRecordedXhr = self._claimXhrBlob(response)
          if (!self._installed || isFrameXhr || claimed || isRecordedXhr) {
            capturedReqBody?.release()
            return response
          }
          try {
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
            capturedReqBody?.release()
            return response
          }
        },
        (error) => {
          const isWhatwg = isWhatwgFetchRejection(error)
          const isFrameXhr =
            isWhatwg && frameXhrs.some((xhr) => xhr.abortedOrErrored && hasSamePath(xhr, capturedUrlInfo))
          const claimed = releaseInFlightAndTryClaim(self._pendingXhrFailedClaims, isWhatwg && !isFrameXhr)
          capturedReqBody?.release()
          if (!self._installed || isFrameXhr || claimed) {
            throw error
          }
          try {
            const endTime = Date.now()
            // React Native's fetch rejects a used Request before it sends anything. expo/fetch does send its body.
            const requestBody = isUsedRequest ? undefined : capturedReqBody
            const record = {
              start: capturedStart,
              urlInfo: capturedUrlInfo,
              method,
              statusCode: undefined,
              timestamp: startTime,
              duration: Math.max(0, endTime - startTime),
              transferSize: undefined,
              rawRequestHeaders: requestHeaders,
              rawResponseHeaders: undefined,
              requestBody: requestBody?.payload,
              responseBody: undefined,
              copiedBodyBytes: bodyBytes(requestBody),
            }
            self._enqueueRecord(record, false, requestBody?.isEvicted)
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
    this._platformResponse = undefined
  }

  private _handleFetchResponse(
    response: Response,
    urlInfo: CleanedUrlInfo,
    start: StartSnapshot,
    method: string,
    startTime: number,
    requestHeaders: Record<string, string>,
    requestBody: HeldRequestBody | undefined,
    requestBodySize: number | undefined
  ): Response {
    const statusCode = typeof response.status === 'number' && response.status > 0 ? response.status : undefined
    const rawResponseHeaders = normalizeHeaderMap(response.headers)

    const emit: EmitResponse = (responseBody, observedBytes, incomplete = false, endTime = Date.now(), readSkipped) => {
      requestBody?.release()
      const transferSize = this._computeTransferSize(
        method,
        statusCode,
        incomplete,
        requestBodySize,
        rawResponseHeaders,
        observedBytes
      )
      const record = {
        start,
        urlInfo,
        method,
        statusCode,
        timestamp: startTime,
        duration: Math.max(0, endTime - startTime),
        transferSize,
        rawRequestHeaders: requestHeaders,
        rawResponseHeaders,
        requestBody: requestBody?.payload,
        responseBody,
        copiedBodyBytes: bodyBytes(requestBody) + (responseBody?.byteLength ?? 0),
      }
      this._enqueueRecord(record, readSkipped, requestBody?.isEvicted)
    }

    if (!this._canStillCopyBody(start)) {
      emit()
      return response
    }

    const preCheck = evaluateResponseBodyPreCheck(
      method,
      statusCode,
      rawResponseHeaders,
      urlInfo.hostname,
      () => response.url
    )
    if (preCheck.action === 'omit') {
      emit()
      return response
    }
    if (preCheck.action === 'marker') {
      emit(preCheck.payload)
      return response
    }

    return this._wrapFetchResponse(response, {
      start,
      contentType: rawResponseHeaders['content-type'],
      requestBody,
      emit,
      finalized: false,
      liveBranches: 0,
      chunks: [],
      totalBytes: 0,
      overflowed: false,
      copyDisabled: false,
      hasOtherChunks: false,
      hasArrived: false,
      expectedBytes: isUndecodedContentEncoding(rawResponseHeaders)
        ? undefined
        : parseContentLength(rawResponseHeaders),
    })
  }

  /** Completes the record with what a method of the response gave the app. */
  private _finishRead(capture: ResponseCapture, method: PropertyKey, result: unknown): void {
    if (capture.finalized) {
      return
    }
    const { start, contentType } = capture
    const requestBytes = bodyBytes(capture.requestBody)
    let body: CapturedResponseBody | undefined
    try {
      if (method === 'blob') {
        const emit = finalizeCapture(capture)
        const endTime = Date.now()
        this._readBlob(result, contentType, start, requestBytes, (payload, byteLength, readSkipped) =>
          emit(payload, byteLength, false, endTime, readSkipped)
        )
        return
      }
      if (method === 'text' && typeof result === 'string') {
        body = this._copyIfRoom(start, requestBytes, result.length, () => classifyResponseText(result))
      } else if (method === 'arrayBuffer' || method === 'bytes') {
        const bytes = asBytes(result)
        body = bytes && this._classifyBytes(start, contentType, requestBytes, bytes)
      }
    } catch {
      // Omit a body that could not be copied; the app already has its result.
    }
    finishResponse(capture, body)
  }

  private _classifyBytes(
    start: StartSnapshot,
    contentType: string | undefined,
    requestBytes: number,
    source: { byteLength: number; slice: () => Uint8Array }
  ): CapturedResponseBody {
    const { byteLength } = source
    const body = this._copyIfRoom(start, requestBytes, byteLength, () => ({
      payload:
        byteLength > MAX_NETWORK_BODY_BYTES
          ? { kind: 'too-large', byteLength: 0 }
          : { kind: 'bytes', bytes: source.slice(), contentType, byteLength },
      byteLength,
    }))
    return body ?? { byteLength }
  }

  /**
   * The app keeps using its response: every method runs on it as if it was not captured, and capture copies the
   * result, or for json() the text that it read. `body` is the only replaced value, by a stream that copies what the
   * app reads. Neither reads ahead, and `response.body` is not touched before the app does, because that switches
   * expo/fetch into streaming.
   */
  private _wrapFetchResponse(response: Response, capture: ResponseCapture): Response {
    const branch = joinResponseCapture(capture)
    let appStream: ReadableStream<Uint8Array> | undefined
    let sourceStream: ReadableStream<Uint8Array> | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let callLock: ReadableStreamDefaultReader<Uint8Array> | undefined
    let ownBodyAtWrap: unknown
    let isReplacedBody = false
    let branchBytes = 0
    let cancelled = false

    const ensureReader = (): ReadableStreamDefaultReader<Uint8Array> =>
      (reader ??= callLock ?? sourceStream!.getReader())

    // Branches carry the same bytes, so only the branch that is furthest ahead copies.
    const copyUnseenBytes = (value: unknown): void => {
      if (isReplacedBody) {
        return
      }
      const bytes = orUndefined(() => asBytes(value))
      if (!bytes) {
        capture.hasOtherChunks = true
        capture.chunks = []
        return
      }
      branchBytes += bytes.byteLength
      const unseenBytes = branchBytes - capture.totalBytes
      if (unseenBytes <= 0 || capture.finalized) {
        return
      }
      capture.totalBytes = branchBytes
      if (capture.copyDisabled || capture.overflowed || capture.hasOtherChunks) {
        return
      }
      if (!this._canStillCopyBody(capture.start)) {
        // Replay stopped or body capture turned off mid-stream: discard partial buffer.
        capture.copyDisabled = true
        capture.chunks = []
      } else if (capture.totalBytes > MAX_NETWORK_BODY_BYTES) {
        capture.overflowed = true
        capture.chunks = []
      } else {
        const copy = orUndefined(() => bytes.slice(bytes.byteLength - unseenBytes))
        if (copy) {
          capture.chunks.push(copy)
        } else {
          capture.copyDisabled = true
          capture.chunks = []
        }
      }
    }

    const finishWithCopiedBytes = (endTime?: number): void => {
      if (capture.finalized) {
        return
      }
      const { chunks, totalBytes } = capture
      if (capture.hasOtherChunks || isReplacedBody) {
        finishResponse(capture, undefined, false, endTime)
      } else if (capture.copyDisabled) {
        finishResponse(capture, { byteLength: totalBytes }, false, endTime)
      } else {
        finishResponse(
          capture,
          this._classifyBytes(capture.start, capture.contentType, bodyBytes(capture.requestBody), {
            byteLength: totalBytes,
            slice: () => concatUint8Arrays(chunks, totalBytes),
          }),
          false,
          endTime
        )
      }
    }

    // The length can still measure compressed bytes when no header says so. An app that reads on finds out, so only
    // one that has stopped after the expected bytes ends the record here.
    const checkExpectedBytes = (): void => {
      clearTimeout(capture.expectedBytesTimer)
      capture.finishAtExpectedBytes = undefined
      if (capture.totalBytes !== capture.expectedBytes) {
        return
      }
      const endTime = Date.now()
      capture.finishAtExpectedBytes = () => finishWithCopiedBytes(endTime)
      capture.expectedBytesTimer = setTimeout(() => {
        try {
          finishWithCopiedBytes(endTime)
        } catch {
          // Nothing of the app is waiting for this.
        }
      }, 0)
    }

    const createAppStream = (source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
      const underlying = {
        async pull(
          controller: ReadableStreamDefaultController<Uint8Array> | ReadableByteStreamController
        ): Promise<void> {
          let activeReader: ReadableStreamDefaultReader<Uint8Array>
          try {
            activeReader = ensureReader()
          } catch (err) {
            // Another method of this response holds the body, which says nothing about the other branches.
            branch.release()
            controller.error(err)
            return
          }
          if (branchBytes === capture.expectedBytes) {
            clearTimeout(capture.expectedBytesTimer)
          }
          try {
            const { done, value } = await activeReader.read()
            if (cancelled) {
              return
            }
            if (done) {
              // A failed read can have used up the bytes of this branch; the other branches still have theirs.
              if (branchBytes > 0 || !branch.isReleased()) {
                finishWithCopiedBytes()
              }
              controller.close()
              // close() leaves a pending BYOB read waiting until its request is answered.
              const { byobRequest } = controller as { byobRequest?: { respond(written: number): void } | null }
              byobRequest?.respond(0)
              return
            }
            // Copy before enqueue(): a byte stream detaches the buffer it is given.
            const seenBytes = capture.totalBytes
            copyUnseenBytes(value)
            if (capture.totalBytes !== seenBytes) {
              checkExpectedBytes()
            }
            controller.enqueue(value as Uint8Array<ArrayBuffer>)
          } catch (err) {
            // Forward the underlying transport error to the app unchanged while dropping partial body.
            finishResponse(capture, undefined, true)
            controller.error(err)
          }
        },
        async cancel(reason: unknown): Promise<void> {
          cancelled = true
          branch.release()
          await ensureReader().cancel(reason)
        },
      }
      // `highWaterMark: 0` keeps pull() strictly lazy until the app actually reads, preserving
      // `response.bodyUsed === false` and `response.clone()` before consumption.
      const strategy = { highWaterMark: 0 }
      if (isByteStream(source)) {
        try {
          return new ReadableStream({ ...underlying, type: 'bytes' }, strategy)
        } catch {
          // This runtime cannot construct byte streams; the app still gets a default stream.
        }
      }
      return new ReadableStream<Uint8Array>(underlying, strategy)
    }

    // Reads the descriptor, because reading `body` itself can switch the response into streaming.
    const getOwnBody = (): unknown => {
      const own = Object.getOwnPropertyDescriptor(response, 'body')
      return own?.get ?? own?.value
    }

    const getBody = (): unknown => {
      const isFixed = isReadOnly(Object.getOwnPropertyDescriptor(response, 'body'))
      const isWrapped = appStream !== undefined && getOwnBody() === ownBodyAtWrap
      if (isWrapped && !isFixed) {
        return appStream
      }
      const { source: given, isReplaced } = readBody(response, this._platformResponse)
      const source = given as ReadableStream<Uint8Array> | null | undefined
      if (isWrapped && !appStream!.locked) {
        // The response was frozen after we wrapped its stream, so the app now reads the stream itself.
        reader?.releaseLock()
        reader = undefined
        branch.release()
      }
      // Or the app put its own stream here after it got ours, which is where that stream normally reads from.
      if (appStream) {
        return source
      }
      if (typeof source?.getReader !== 'function' || source.locked || typeof ReadableStream !== 'function') {
        return source
      }
      if (isFixed) {
        branch.release()
        return source
      }
      sourceStream = source
      ownBodyAtWrap = getOwnBody()
      isReplacedBody = isReplaced
      return (appStream = createAppStream(source))
    }

    const releaseCallLock = (): void => {
      if (callLock !== reader) {
        callLock?.releaseLock()
      }
      callLock = undefined
    }

    // The app's reader locks only our stream. The runtime has to refuse the call as it would for its own.
    const withAppLock = <T>(call: () => T): T => {
      if (!appStream?.locked) {
        // A method that the app replaced can release its reader and then call the original.
        releaseCallLock()
      } else if (!sourceStream!.locked) {
        callLock = sourceStream!.getReader()
      }
      try {
        return call()
      } finally {
        releaseCallLock()
      }
    }

    const observeRead = (
      call: () => unknown,
      finish: (result: unknown) => void,
      failedAfterRead: (err: unknown) => boolean
    ): unknown => {
      let result: unknown
      try {
        result = withAppLock(call)
      } catch (err) {
        branch.release()
        throw err
      }
      if (typeof (result as PromiseLike<unknown> | undefined)?.then !== 'function') {
        finish(result)
        return result
      }
      return (result as PromiseLike<unknown>).then(
        (value) => {
          finish(value)
          return value
        },
        (err) => {
          branch.release(failedAfterRead(err))
          throw err
        }
      )
    }

    return new Proxy(response, {
      // Methods get the real response as `this`, never the proxy, or they fail the platform's brand checks.
      get: (target, prop) => {
        if (prop === 'body') {
          return getBody()
        }
        const value: unknown = Reflect.get(target, prop, target)
        if (typeof value !== 'function' || prop === 'constructor') {
          return value
        }
        if (isReadOnly(Object.getOwnPropertyDescriptor(target, prop))) {
          if (prop === 'clone' || BODY_METHODS.has(prop)) {
            branch.release()
          }
          return value
        }
        if (prop === 'clone') {
          return (...args: unknown[]) => {
            const isOurBody = getOwnBody() === ownBodyAtWrap
            const cloned = withAppLock(() => value.apply(target, args))
            if (!cloned || typeof cloned !== 'object') {
              return cloned
            }
            if (appStream && !reader && isOurBody) {
              // clone() took the source stream and gave the response a new one.
              sourceStream = (target.body as ReadableStream<Uint8Array> | null) ?? sourceStream
              ownBodyAtWrap = getOwnBody()
            }
            return this._wrapFetchResponse(cloned, capture)
          }
        }
        if (!BODY_METHODS.has(prop)) {
          return value.bind(target)
        }
        // Decided now: by the time the app calls this method, it can have put its own in the same place.
        const isReplaced = hasReplacedBodyMethod(target, this._platformResponse)
        if (isReplaced || prop !== 'json') {
          const finish = isReplaced
            ? () => finishResponse(capture)
            : (result: unknown) => this._finishRead(capture, prop, result)
          return (...args: unknown[]) =>
            observeRead(
              () => value.apply(target, args),
              finish,
              () => false
            )
        }
        const textMethod = getTextMethod(target)
        return (...args: unknown[]) => {
          let text: unknown
          const onText = (received: unknown): void => {
            text = received
          }
          const finish = (): void => this._finishRead(capture, 'text', text)
          return observeRead(
            () => callJsonWatchingText(target, textMethod, onText, () => value.apply(target, args)),
            finish,
            (err) => {
              if (text !== undefined) {
                finish()
              }
              // json() only starts to parse once it has the whole body.
              return err instanceof SyntaxError
            }
          )
        }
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
