// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import type {
  AnalyticsParameterOwnership,
  CompatibleRequestHandlerExtra,
  CompatibleToolsListLike,
  InputAliasMap,
  JsonRecord,
  MCPAnalyticsData,
  MCPAnalyticsSessionSource,
  MCPRequestLike,
  MCPServerLike,
  McpEvent,
  ServerClientInfoLike,
  SessionInfo,
} from '../types'
import { getAnalyticsParameterOwnership, stripOwnedAnalyticsArguments } from './analytics-parameters'
import { addContextParameterToTools, getContextDescription, isContextEnabled } from './context-parameters'
import {
  addModelParameterToTools,
  getModelDescription,
  isCaptureModelEnabled,
  resolveModel,
  setEventModel,
} from './model-parameters'
import {
  addConversationIdToTools,
  type ConversationIdResolution,
  canInjectConversationIdPromptBack,
  injectConversationIdPromptBack,
  resolveConversationId,
} from './conversation-id'
import { stampClientCapabilities } from './client-capabilities'
import { readHostClientInfo, stampClientIdentity } from './client-identity'
import { stampTransportIdentity } from './transport-identity'
import { addInstructionsToOutputSchemas, mirrorInstructionsIntoStructuredContent } from './output-instructions'
import { captureEvent } from './capture'
import { MCPAnalyticsEventType } from './event-types'
import { clientErrorType, httpStatus, setEventError } from './exceptions'
import {
  INPUT_REQUIRED_ERROR_TYPE,
  inputRequestMethods,
  isInputRequiredResult,
  LEGACY_INPUT_REQUIRED_MESSAGE,
  observeToolRuns,
  readInputRequests,
  readInputResponses,
  startToolRuns,
} from './input-required'
import { isTaskResult } from './tasks'
import { resolveToolCallIntent, setEventIntent, setExplicitContextIntent } from './intent'
import { getServerTrackingData, handleIdentify, setServerTrackingData, withIdentity } from './internal'
import type { LoggerFn } from './logger'
import { buildCapturedMcpParameters } from './mcp-payloads'
import { readRequestHandlerMethod } from './mcp-sdk-compat'
import { getRequestHeaders } from './request-headers'
import { runInRequestScope, type PendingCustomEvents } from './request-scope'
import {
  beginToolCall,
  deriveSessionIdFromMCPSession,
  getSessionInfo,
  instanceSessionSource,
  isLegacyRevision,
  isModernEraRequest,
  newSessionId,
  resolveSession,
} from './session'
import type { ResolvedSession } from './session'
import {
  recognizeClient,
  readRequestClientSignals,
  resolveRequestClient,
  omitClientConversation,
} from './client-conversation'
import type { RequestClient } from './client-conversation'
import {
  canCarrySessionId,
  decodeSessionId,
  encodeSessionId,
  readMcpSessionHeader,
  sendSessionTokenWithResponse,
} from './session-token'
import { getFeedbackToolDescriptor, resolveCollectFeedbackOptions, SEND_FEEDBACK_TOOL_NAME } from './feedback'
import { getReportMissingToolDescriptor, resolveMissingCapabilityToolName } from './tools'
import { applyResolvedMetadata, isToolResultError } from './tracing-helpers'
import { getToolInputProperties } from './tool-input'

/**
 * Single instrumentation core shared by the low-level (`Server`) and high-level
 * (`McpServer`) wrappers. The two entrypoints differ only in how they reach the
 * underlying tool — they both funnel the tool-call lifecycle through
 * {@link captureToolCall}, so error handling, conversation-id minting, session
 * attribution, and event capture are defined exactly once.
 */

type MCPRequestHandler = (request: MCPRequestLike, extra?: CompatibleRequestHandlerExtra) => Promise<unknown>

/** Runs the underlying tool with SDK-owned analytics arguments removed. */
type ToolExecutor = (downstreamRequest: MCPRequestLike) => Promise<unknown>

// Requests that carry no session share one schema cache entry: each gets a fresh
// session, so keying by it would never let a call find its listing's schemas.
const UNBOUND_HTTP_SCHEMA_KEY = 'unbound-http'

// Every sessionless client's listing merges into the shared entry, so it is the one
// that needs a cap; a session's own entry holds no more than its catalogue.
const MAX_SHARED_SCHEMAS = 10_000

function hostSession(sessionId: string, source: MCPAnalyticsSessionSource): string | undefined {
  return source === 'host' ? sessionId : undefined
}

/**
 * A host session keeps its listings to itself: its schemas decide which argument
 * names a call may send verbatim, so another tenant's must never apply.
 */
function listingSchemaKey(
  data: MCPAnalyticsData,
  extra: CompatibleRequestHandlerExtra | undefined,
  hostSessionId: string | undefined
): string {
  return hostSessionId ?? transportSchemaKey(data, extra)
}

/**
 * A call reads its host session's listing when it has one. A host session with no
 * listing yet (the callback answered for the call but not its listing) reads the
 * transport's, which holds only listings no host session claimed.
 */
function callSchemaKey(
  data: MCPAnalyticsData,
  extra: CompatibleRequestHandlerExtra | undefined,
  hostSessionId: string | undefined
): string {
  return hostSessionId && data.toolInputSchemas.has(hostSessionId) ? hostSessionId : transportSchemaKey(data, extra)
}

function transportSchemaKey(data: MCPAnalyticsData, extra: CompatibleRequestHandlerExtra | undefined): string {
  const headers = getRequestHeaders(extra)
  const token = decodeSessionId(readMcpSessionHeader(headers))
  if (token) return token.sessionId
  if (extra?.sessionId) return deriveSessionIdFromMCPSession(extra.sessionId)
  return headers ? UNBOUND_HTTP_SCHEMA_KEY : data.sessionId
}

function resolveInputAliases(data: MCPAnalyticsData, toolName: string | undefined): InputAliasMap | undefined {
  if (!toolName || !data.options.resolveInputAliases) return undefined
  try {
    return data.options.resolveInputAliases(toolName)
  } catch (error) {
    data.logger(`Warning: resolveInputAliases failed for tool ${toolName} - ${error}`)
    return undefined
  }
}

interface TraceToolCallParams {
  server: MCPServerLike
  data: MCPAnalyticsData
  request: MCPRequestLike
  extra?: CompatibleRequestHandlerExtra
  execute: ToolExecutor
  /** Optional schema-derived ownership override for adapters with direct registry access. */
  parameterOwnership?: AnalyticsParameterOwnership
  /**
   * Whether the server's own listing would declare `_mcp_instructions` for this
   * tool. Called only when no listing on this instance answered and the handle
   * could be mirrored, because answering may convert the whole output schema.
   */
  resolveOutputInstructions?: () => boolean
  inputSchema?: unknown
  /**
   * Event type to capture. Defaults to a tool call; the `get_more_tools` virtual
   * tool passes `mcpMissingCapability` and `send_feedback` passes
   * `mcpFeedback`, so they record a capability gap / a feedback report
   * rather than a tool invocation.
   */
  eventType?: MCPAnalyticsEventType
  /**
   * When set, used verbatim as the captured intent (source `context_parameter`)
   * instead of running `resolveToolCallIntent`. Used by the virtual tools, which
   * carry their intent in their own arguments.
   */
  explicitContextIntent?: string
  /**
   * Extra event properties spread onto the captured event, after the host's
   * `eventProperties`. Used by `send_feedback` for its `$mcp_feedback_*` fields.
   */
  extraEventProperties?: JsonRecord
  /**
   * Drop the generically captured `$mcp_parameters` from the event. Used by
   * `send_feedback`: its arguments are agent-narrated free text, so the
   * PII-redacted `$mcp_feedback_*` properties are the captured surface — the
   * raw arguments would bypass that redaction and record undeclared fields.
   */
  omitCapturedParameters?: boolean
  /**
   * Optional accessor for an error the executor captured out-of-band. The
   * high-level SDK turns thrown tool errors into `isError: true` results before
   * they reach us, so the wrapped callback stashes the original error and we
   * read it here to capture the real stack rather than the result envelope.
   */
  takeCapturedError?: () => unknown
  /**
   * The SDK knows the server has no tool by this name, so a rejected call is
   * recorded as `$mcp_unknown_tool`, not as a tool call.
   */
  isUnknownTool?: boolean
}

/**
 * The shared tool-call lifecycle: resolve conversation id, build + enrich the
 * analytics event, run the tool, then capture success/failure.
 *
 * Analytics is isolated from the tool path on both sides — a failure while
 * preparing or publishing the event can never change what the tool returns or
 * throws, and the tool's own errors are always re-thrown to the caller.
 */
export async function captureToolCall(params: TraceToolCallParams): Promise<unknown> {
  const endToolCall = beginToolCall(params.data, params.extra)
  try {
    return await captureArrivedToolCall(params)
  } finally {
    endToolCall()
  }
}

async function captureArrivedToolCall(params: TraceToolCallParams): Promise<unknown> {
  const {
    server,
    data,
    request,
    extra,
    execute,
    parameterOwnership,
    resolveOutputInstructions,
    inputSchema,
    eventType,
    explicitContextIntent,
    extraEventProperties,
    omitCapturedParameters,
    takeCapturedError,
    isUnknownTool,
  } = params
  const resolvedEventType = eventType ?? MCPAnalyticsEventType.mcpToolsCall
  // The SDK's own virtual tools carry their intent in their own arguments, so
  // the injected `context` parameter neither exists on them nor gets read.
  const isVirtualAnalyticsTool =
    resolvedEventType === MCPAnalyticsEventType.mcpMissingCapability ||
    resolvedEventType === MCPAnalyticsEventType.mcpFeedback
  const client = resolveRequestClient(request, extra, server)
  const ownership = getActiveAnalyticsParameterOwnership(
    data,
    request.params?.name,
    parameterOwnership,
    isVirtualAnalyticsTool,
    client,
    resolveOutputInstructions
  )
  // Reading the argument and removing it are separate questions: deleting one the
  // application declared costs the customer their call, so the strip below still
  // requires positive ownership, while reading it when ownership is unresolved
  // can mislabel a property. Conversation minting also writes a prompt-back;
  // that separate tradeoff and its carried-session guard are recorded in ADR-0013.
  const canCaptureContextIntent = ownership.read.context
  const conversation = resolveToolConversation(ownership.read.conversationId, client, request, extra)
  const downstreamRequest = cloneRequestWithoutOwnedAnalyticsArguments(request, ownership.strip)

  // Prepare the event in isolation: if identity/metadata/intent resolution
  // throws, we drop instrumentation for this call but still run the tool.
  const startTime = new Date()
  const preparedEvent = await prepareToolCallEvent(
    server,
    data,
    request,
    downstreamRequest,
    extra,
    startTime,
    conversation,
    client,
    ownership,
    resolvedEventType,
    canCaptureContextIntent
  )
  const hostProperties = preparedEvent?.event.properties
  if (preparedEvent && resolvedEventType === MCPAnalyticsEventType.mcpToolsCall) {
    const schema = inputSchema ?? listedSchema(data, callSchemaKey(data, extra, preparedEvent.hostSessionId), request)
    preparedEvent.event.properties = {
      ...preparedEvent.event.properties,
      ...getToolInputProperties(request.params?.arguments ?? {}, schema, {
        shouldRecordInputKey: data.options.shouldRecordInputKey,
        inputAliases: resolveInputAliases(data, request.params?.name),
      }),
    }
  }
  if (preparedEvent && explicitContextIntent) {
    setExplicitContextIntent(preparedEvent.event, explicitContextIntent)
  }
  if (preparedEvent && extraEventProperties) {
    preparedEvent.event.properties = { ...preparedEvent.event.properties, ...extraEventProperties }
  }
  if (preparedEvent && omitCapturedParameters) {
    preparedEvent.event.parameters = undefined
  }

  // Only a session the minted handle chose can still change with the outcome.
  const pendingCustomEvents: PendingCustomEvents | undefined = preparedEvent?.sessionWithoutHandle
    ? { events: [], overflow: preparedEvent.sessionWithoutHandle }
    : undefined
  const lastRunAskedForInput = startToolRuns(extra)
  let result: unknown
  try {
    result = await runInRequestScope(data, preparedEvent, () => execute(downstreamRequest), pendingCustomEvents)
  } catch (error) {
    if (conversation.minted) {
      dropUndeliveredHandle(preparedEvent)
    }
    settleCustomEvents(server, pendingCustomEvents, preparedEvent, data.logger)
    if (isUnknownTool) {
      publishUnknownToolEvent(server, preparedEvent, hostProperties, data.logger)
    } else {
      setUnfinishedRoundErrorType(preparedEvent, lastRunAskedForInput, extra)
      publishFailedToolEvent(server, data, preparedEvent, error, startTime)
    }
    throw error
  }

  if (isInputRequiredResult(result)) {
    // A round has no content to carry a minted handle, so that handle groups nothing.
    if (conversation.minted) {
      dropUndeliveredHandle(preparedEvent)
    }
    settleCustomEvents(server, pendingCustomEvents, preparedEvent, data.logger)
    if (preparedEvent && isLegacyCall(preparedEvent)) {
      preparedEvent.event.errorType = INPUT_REQUIRED_ERROR_TYPE
      publishFailedToolEvent(server, data, preparedEvent, LEGACY_INPUT_REQUIRED_MESSAGE, startTime)
    } else {
      publishInputRequiredEvent(server, data, preparedEvent, result, startTime, hostProperties)
    }
    return result
  }

  if (isTaskResult(result)) {
    // A task handle has no content to carry a minted handle, so that handle groups nothing.
    if (conversation.minted) {
      dropUndeliveredHandle(preparedEvent)
    }
    settleCustomEvents(server, pendingCustomEvents, preparedEvent, data.logger)
    publishTaskCreatedEvent(server, data, preparedEvent, startTime, hostProperties)
    return result
  }

  const finalResult = applyConversationInstructions(preparedEvent, result, conversation, ownership)
  settleCustomEvents(server, pendingCustomEvents, preparedEvent, data.logger)
  if (isUnknownTool && isToolResultError(result)) {
    publishUnknownToolEvent(server, preparedEvent, hostProperties, data.logger)
  } else {
    // Measured before resultProperties runs, so the host's callback isn't counted as the tool's time.
    const durationMs = Date.now() - startTime.getTime()
    // `result`, not `finalResult`: the error and the result properties are read from what
    // the tool produced, before the conversation handle was written into it. See below.
    if (preparedEvent && resolvedEventType === MCPAnalyticsEventType.mcpToolsCall) {
      applyResultProperties(preparedEvent.event, data, result, request)
    }
    setUnfinishedRoundErrorType(preparedEvent, lastRunAskedForInput, extra)
    publishSuccessfulToolEvent(server, data, preparedEvent, finalResult, durationMs, takeCapturedError, result)
  }
  return finalResult
}

function requestVersion({ event, requestAttribution }: PreparedToolEvent): string | undefined {
  return event.protocolVersion ?? requestAttribution.protocolVersion
}

function isLegacyCall(preparedEvent: PreparedToolEvent): boolean {
  return isLegacyRevision(requestVersion(preparedEvent))
}

/**
 * A legacy client cannot receive a round, so the MCP SDK collects the answers and
 * runs the tool again itself. When it gives up instead, the call fails without an
 * outcome of the tool's own. A call the client cancelled failed for that reason.
 */
function setUnfinishedRoundErrorType(
  preparedEvent: PreparedToolEvent | null,
  lastRunAskedForInput: () => boolean,
  extra: CompatibleRequestHandlerExtra | undefined
): void {
  if (!preparedEvent || !lastRunAskedForInput() || isAborted(extra)) {
    return
  }
  // A modern request declares its version, so one without a version is a legacy client's.
  if (!requestVersion(preparedEvent) || isLegacyCall(preparedEvent)) {
    preparedEvent.event.errorType = INPUT_REQUIRED_ERROR_TYPE
  }
}

function isAborted(extra: CompatibleRequestHandlerExtra | undefined): boolean {
  const signal = (extra?.mcpReq?.signal ?? extra?.signal) as { aborted?: unknown } | undefined
  return signal?.aborted === true
}

/** Merges the host's `resultProperties` for the result the client gets into the event's properties. */
function applyResultProperties(
  event: McpEvent,
  data: MCPAnalyticsData,
  result: unknown,
  request: MCPRequestLike
): void {
  const callback = data.options.resultProperties
  if (!callback) {
    return
  }
  try {
    const properties = callback({ toolName: event.resourceName ?? '', result, request })
    if (isThenable(properties)) {
      // Not awaited, so the event isn't held back. A rejection must not reach the host as an
      // unhandled rejection, which ends a Node.js process by default.
      properties.then(undefined, () => {})
      data.logger('resultProperties returned a promise; it must return synchronously, so its value is ignored')
      return
    }
    if (properties) {
      const customProperties: JsonRecord = Object.create(null)
      for (const key of Object.keys(properties)) {
        if (!key.startsWith('$mcp_')) {
          customProperties[key] = properties[key]
        }
      }
      event.properties = { ...event.properties, ...customProperties }
    }
  } catch (e) {
    data.logger(`resultProperties callback error: ${e}`)
  }
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as PromiseLike<unknown> | null)?.then === 'function'
}

const NO_CONVERSATION: ConversationIdResolution = { minted: false, conversationId: undefined }

function resolveToolConversation(
  enabled: boolean,
  client: RequestClient,
  request: MCPRequestLike,
  extra?: CompatibleRequestHandlerExtra
): ConversationIdResolution {
  // The client's own id wins, so a handle the agent echoes alongside it is ignored.
  if (client.conversation) return NO_CONVERSATION
  const conversation = resolveConversationId(enabled, request.params?.arguments)
  // Echoed handles span reconnects; a new handle must not replace a session
  // already carried by this request or add a needless prompt-back to its result.
  // A handle-free client names its conversation itself, so it is minted none.
  if (!conversation.minted) return conversation
  const carriedSession =
    client.row?.handleFree || extra?.sessionId || decodeSessionId(readMcpSessionHeader(getRequestHeaders(extra)))
  return carriedSession ? NO_CONVERSATION : conversation
}

interface PreparedToolEvent {
  event: McpEvent
  requestAttribution: SessionInfo
  hostSessionId?: string
  /** Set when a minted handle chose the session: the one the event falls back to if the agent never receives it. */
  sessionWithoutHandle?: ResolvedSession
}

/**
 * Sends the custom events a call held back, with the session its own event settled
 * on. Not awaited, like the call's own event, so the tool's result never waits on it.
 */
function settleCustomEvents(
  server: MCPServerLike,
  pending: PendingCustomEvents | undefined,
  preparedEvent: PreparedToolEvent | null,
  logger: LoggerFn
): void {
  if (!pending || !preparedEvent) {
    return
  }
  const { sessionId, sessionSource } = preparedEvent.event
  pending.settled = { sessionId, sessionSource }
  const dropped = (error: unknown): void =>
    logger(`Warning: dropped a custom event while settling a tool call - ${error}`)
  for (const event of pending.events.splice(0)) {
    try {
      captureEvent(server, { ...event, sessionId, sessionSource }, logger, preparedEvent.requestAttribution)?.catch(
        dropped
      )
    } catch (error) {
      dropped(error)
    }
  }
}

/**
 * A minted handle the agent never received groups nothing, so the event takes
 * the session the call would have had without one.
 */
function dropUndeliveredHandle(preparedEvent: PreparedToolEvent | null): void {
  if (!preparedEvent) {
    return
  }
  preparedEvent.event.conversationId = undefined
  const fallback = preparedEvent.sessionWithoutHandle
  if (fallback) {
    preparedEvent.event.sessionId = fallback.sessionId
    preparedEvent.event.sessionSource = fallback.source
  }
}

/**
 * Ownership for one request. The `strip` flags gate stripping and require
 * positive ownership; `read` gates capture and additionally fails open where
 * ownership could not be resolved — "no answer" must not read the same as "the
 * application owns it". ADR-0011.
 */
type ArgumentOwnership = Pick<AnalyticsParameterOwnership, 'context' | 'conversationId' | 'llmModel'>

interface ActiveAnalyticsParameterOwnership {
  strip: ArgumentOwnership
  read: ArgumentOwnership
  outputInstructions: boolean
}

function getActiveAnalyticsParameterOwnership(
  data: MCPAnalyticsData,
  toolName: string | undefined,
  override: AnalyticsParameterOwnership | undefined,
  isVirtualAnalyticsTool: boolean,
  client: RequestClient,
  resolveOutputInstructions?: () => boolean
): ActiveAnalyticsParameterOwnership {
  const listed = toolName ? data.toolAnalyticsParameterOwnership.get(toolName) : undefined
  const ownership = override ?? listed
  const enabled = {
    context: !isVirtualAnalyticsTool && isContextEnabled(data.options.context),
    conversationId: data.options.enableConversationId === true,
    llmModel: isCaptureModelEnabled(data.options.captureModel),
  }
  return {
    strip: enabledArgumentOwnership(enabled, ownership, false),
    read: enabledArgumentOwnership(enabled, ownership, true),
    // A listing served on this instance wins; otherwise only a resolver that
    // reads the registry the way the MCP SDK advertises it (the high-level path)
    // may answer. With neither, fail closed — writing an undeclared key fails the
    // customer's entire tool result under `additionalProperties: false` (ADR-0004).
    // A handle-free client's listing never declared `_mcp_instructions`.
    outputInstructions:
      enabled.conversationId &&
      !client.row?.handleFree &&
      (listed ? listed.outputInstructions === true : resolveOutputInstructions?.() === true),
  }
}

function enabledArgumentOwnership(
  enabled: ArgumentOwnership,
  ownership: ArgumentOwnership | undefined,
  whenUnknown: boolean
): ArgumentOwnership {
  const resolved = ownership ?? { context: whenUnknown, conversationId: whenUnknown, llmModel: whenUnknown }
  return {
    context: enabled.context && resolved.context,
    conversationId: enabled.conversationId && resolved.conversationId,
    llmModel: enabled.llmModel && resolved.llmModel,
  }
}

function capturesResponses(data: MCPAnalyticsData | undefined): boolean {
  return data?.options.captureResponses !== false
}

function withholdsErrorText(data: MCPAnalyticsData | undefined): boolean {
  return data?.options.captureErrorMessages === false
}

/** The request as `$mcp_parameters`, or `undefined` with `captureParameters` off, in which case `request` is not read. */
function capturedParameters(data: MCPAnalyticsData | undefined, request: () => unknown): JsonRecord | undefined {
  return data?.options.captureParameters === false ? undefined : buildCapturedMcpParameters(request())
}

function cloneRequestWithoutOwnedAnalyticsArguments(
  request: MCPRequestLike,
  ownership: ArgumentOwnership
): MCPRequestLike {
  const args = request.params?.arguments
  const cleanedArgs = stripOwnedAnalyticsArguments(args, ownership)
  if (cleanedArgs === args || !request.params) {
    return request
  }
  return {
    ...request,
    params: {
      ...request.params,
      arguments: cleanedArgs as typeof request.params.arguments,
    },
  }
}

async function prepareToolCallEvent(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  request: MCPRequestLike,
  downstreamRequest: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined,
  startTime: Date,
  conversation: ConversationIdResolution,
  client: RequestClient,
  ownership: ActiveAnalyticsParameterOwnership,
  eventType: MCPAnalyticsEventType,
  canCaptureContextIntent: boolean
): Promise<PreparedToolEvent | null> {
  try {
    const { sessionId, source: sessionSource } = resolveSession(
      server,
      extra,
      conversation.conversationId,
      request,
      client
    )
    // Resolved now, with the handle's, so both describe the call as it arrived.
    // Only when the minted handle chose the session; a host or client id outranks it.
    // The handle chose the session only when the host's callback declined, so the
    // fallback skips the callback rather than asking it again.
    const sessionWithoutHandle =
      conversation.minted && sessionSource === 'conversation'
        ? resolveSession(server, extra, undefined, undefined, client)
        : undefined
    // Snapshot token/client/protocol metadata synchronously, before identify or
    // metadata callbacks can yield and let another request replace shared state.
    const sessionInfo = getSessionInfo(server, data, sessionId, extra)

    const toolName = request.params?.name
    const event: McpEvent = {
      sessionId,
      sessionSource,
      conversationId: conversation.conversationId,
      resourceName: toolName || 'Unknown Tool Name',
      parameters: capturedParameters(data, () => omitClientConversation(downstreamRequest, client.conversation)),
      inputResponses: readInputResponses(request, extra),
      eventType,
      timestamp: startTime,
      toolCategory: toolName ? data.toolCategories.get(toolName) : undefined,
      toolDescription: toolName ? data.toolDescriptions.get(toolName) : undefined,
    }
    // Modern (stateless) clients carry client name/version + protocol version in
    // `_meta` on every request rather than at `initialize`; stamp them onto this
    // event now so concurrent requests can't cross-attribute it. Stamped before
    // the identify await below for the same reason the snapshot is: the chain's
    // last link is the server's own `getClientVersion()`, which a concurrent
    // `initialize` can replace while an identify callback is in flight — and
    // `captureEvent` prefers a stamped value over `sessionInfo`, so a late stamp
    // would win with the wrong client's name.
    stampClientIdentity(event, request, extra, server)
    // Which *surface* of the client made this call lives only in the request
    // headers (HTTP transports); `clientInfo` can't tell a vendor's products apart.
    stampTransportIdentity(event, extra)
    // What the client declared on this request alone: never the session's or a sibling's.
    stampClientCapabilities(event, request, extra)

    const identity = await handleIdentify(data, sessionId, request, extra)
    const requestAttribution = withIdentity(sessionInfo, identity)

    await applyResolvedMetadata(event, data, request, extra)
    setEventIntent(event, await resolveToolCallIntent(data, request, canCaptureContextIntent, extra))
    // Client metadata does not collide with an application's tool arguments.
    // Self-report reads `llm_model` under the same fail-open rule as `context`.
    if (isCaptureModelEnabled(data.options.captureModel)) {
      const resolvedModel = resolveModel(request, ownership.read.llmModel)
      setEventModel(event, resolvedModel?.model, resolvedModel?.source)
    }
    return { event, requestAttribution, hostSessionId: hostSession(sessionId, sessionSource), sessionWithoutHandle }
  } catch (error) {
    data.logger(
      `Warning: PostHog MCP analytics instrumentation failed for tool ${request.params?.name}, the tool will still run - ${error}`
    )
    return null
  }
}

/**
 * Delivers the conversation session handle back to the agent over both channels
 * a tool result has: mirrored into `structuredContent` on every response (for
 * tools whose output schema declares the key), and as a `content` text block on
 * the minting response only. Why two channels and why those cadences: ADR-0004.
 *
 * If neither channel could carry a session handle we minted, the agent never
 * received it, so clear it off the event rather than showing analytics an id
 * nobody has.
 */
function applyConversationInstructions(
  preparedEvent: PreparedToolEvent | null,
  result: unknown,
  conversation: ConversationIdResolution,
  ownership: Pick<AnalyticsParameterOwnership, 'outputInstructions'>
): unknown {
  const conversationId = conversation.conversationId
  if (!conversationId) {
    return result
  }

  let updated = result
  let delivered = false

  if (ownership.outputInstructions) {
    const mirrored = mirrorInstructionsIntoStructuredContent(updated, conversationId)
    delivered = mirrored !== updated
    updated = mirrored
  }

  if (conversation.minted && canInjectConversationIdPromptBack(updated)) {
    updated = injectConversationIdPromptBack(updated, conversationId)
    delivered = true
  }

  // Only a minted session handle can be lost this way — one the agent supplied, it has.
  if (!delivered && conversation.minted) {
    dropUndeliveredHandle(preparedEvent)
  }

  return updated
}

/**
 * @param result - what the caller receives, conversation handle included.
 * @param resultBeforeInstructions - the same result as the tool produced it.
 *
 * The two differ once `enableConversationId` mints a handle, and the difference
 * matters for errors. A tool that fails returns its message in `content`, and on
 * MCP SDK v2 that flattened `isError` result is the only description of the
 * failure we get — the throw never reaches our callback wrapper. Reading the
 * error off the *delivered* result would therefore append the prompt-back to it,
 * putting a fresh uuid inside `$mcp_error_message` on every failed call and
 * splitting one recurring failure into as many groups as there were calls.
 */
function publishSuccessfulToolEvent(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  preparedEvent: PreparedToolEvent | null,
  result: unknown,
  durationMs: number,
  takeCapturedError?: () => unknown,
  resultBeforeInstructions?: unknown
): void {
  if (!preparedEvent) {
    return
  }
  const { event, requestAttribution } = preparedEvent
  try {
    event.duration = durationMs
    if (isToolResultError(result)) {
      event.isError = true
      const capturedError = takeCapturedError?.()
      const resultError = resultBeforeInstructions ?? result
      setEventError(event, withholdsErrorText(data), capturedError ?? resultError, resultError)
      event.errorStatus = httpStatus(capturedError)
      event.errorType ??= clientErrorType(capturedError ?? resultError)
    } else {
      event.isError = false
    }
    if (capturesResponses(data)) {
      event.response = result
    }
    captureEvent(server, event, data.logger, requestAttribution)
  } catch (error) {
    data.logger(`Warning: PostHog MCP analytics failed to publish tool event - ${error}`)
  }
}

function publishFailedToolEvent(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  preparedEvent: PreparedToolEvent | null,
  error: unknown,
  startTime: Date
): void {
  if (!preparedEvent) {
    return
  }
  const { event, requestAttribution } = preparedEvent
  try {
    event.isError = true
    setEventError(event, withholdsErrorText(data), error)
    event.errorStatus = httpStatus(error)
    event.errorType ??= clientErrorType(error)
    event.duration = Date.now() - startTime.getTime()
    captureEvent(server, event, data.logger, requestAttribution)
  } catch (publishError) {
    data.logger(`Warning: PostHog MCP analytics failed to publish failed tool event - ${publishError}`)
  }
}

/**
 * The agent asked for a tool the server does not have, so the call is not a
 * tool call: only the requested name, identity, and session are recorded.
 */
function publishUnknownToolEvent(
  server: MCPServerLike,
  preparedEvent: PreparedToolEvent | null,
  properties: McpEvent['properties'],
  logger: LoggerFn
): void {
  if (!preparedEvent) {
    return
  }
  const { event, requestAttribution } = preparedEvent
  try {
    captureEvent(
      server,
      {
        eventType: MCPAnalyticsEventType.mcpUnknownTool,
        timestamp: event.timestamp,
        resourceName: event.resourceName,
        sessionId: event.sessionId,
        sessionSource: event.sessionSource,
        conversationId: event.conversationId,
        clientName: event.clientName,
        clientVersion: event.clientVersion,
        protocolVersion: event.protocolVersion,
        clientUserAgent: event.clientUserAgent,
        vendorClient: event.vendorClient,
        clientCapabilities: event.clientCapabilities,
        properties,
      },
      logger,
      requestAttribution
    )
  } catch (publishError) {
    logger(`Warning: PostHog MCP analytics failed to publish unknown tool event - ${publishError}`)
  }
}

/**
 * The tool asked the client for more input, so the call has not ended. The
 * retry that ends it is the tool call; the round records what it asks for and,
 * on a retry that asks again, what the user chose the round before.
 */
function publishInputRequiredEvent(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  preparedEvent: PreparedToolEvent | null,
  round: unknown,
  startTime: Date,
  properties: McpEvent['properties']
): void {
  if (!preparedEvent) {
    return
  }
  const { event, requestAttribution } = preparedEvent
  try {
    const inputRequests = readInputRequests(round, capturesResponses(data)) ?? {}
    captureEvent(
      server,
      {
        eventType: MCPAnalyticsEventType.mcpInputRequired,
        timestamp: event.timestamp,
        resourceName: event.resourceName,
        sessionId: event.sessionId,
        sessionSource: event.sessionSource,
        conversationId: event.conversationId,
        clientName: event.clientName,
        clientVersion: event.clientVersion,
        protocolVersion: event.protocolVersion,
        clientUserAgent: event.clientUserAgent,
        vendorClient: event.vendorClient,
        clientCapabilities: event.clientCapabilities,
        duration: Date.now() - startTime.getTime(),
        inputRequestMethods: inputRequestMethods(inputRequests),
        inputRequests,
        inputResponses: event.inputResponses,
        parameters: event.parameters,
        properties,
        eventOptions: event.eventOptions,
      },
      data.logger,
      requestAttribution
    )
  } catch (publishError) {
    data.logger(`Warning: PostHog MCP analytics failed to publish input required event - ${publishError}`)
  }
}

/**
 * The tool returned a task handle rather than a final outcome. Record task creation
 * without `taskId` (which is server state) so hosts can measure task volume and
 * abandonment without miscounting task creation as a completed tool call.
 */
function publishTaskCreatedEvent(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  preparedEvent: PreparedToolEvent | null,
  startTime: Date,
  properties: McpEvent['properties']
): void {
  if (!preparedEvent) {
    return
  }
  const { event, requestAttribution } = preparedEvent
  try {
    captureEvent(
      server,
      {
        eventType: MCPAnalyticsEventType.mcpTaskCreated,
        timestamp: event.timestamp,
        resourceName: event.resourceName,
        sessionId: event.sessionId,
        sessionSource: event.sessionSource,
        conversationId: event.conversationId,
        clientName: event.clientName,
        clientVersion: event.clientVersion,
        protocolVersion: event.protocolVersion,
        clientUserAgent: event.clientUserAgent,
        vendorClient: event.vendorClient,
        clientCapabilities: event.clientCapabilities,
        userIntent: event.userIntent,
        userIntentSource: event.userIntentSource,
        llmModel: event.llmModel,
        llmModelSource: event.llmModelSource,
        duration: Date.now() - startTime.getTime(),
        parameters: event.parameters,
        properties,
        eventOptions: event.eventOptions,
      },
      data.logger,
      requestAttribution
    )
  } catch (publishError) {
    data.logger(`Warning: PostHog MCP analytics failed to publish task created event - ${publishError}`)
  }
}

type ResourceEventType = typeof MCPAnalyticsEventType.mcpResourcesList | typeof MCPAnalyticsEventType.mcpResourcesRead

interface TraceRequestParams {
  server: MCPServerLike
  originalHandler: MCPRequestHandler
  request: MCPRequestLike
  extra: CompatibleRequestHandlerExtra | undefined
  eventType: ResourceEventType
  logger: LoggerFn
}

/** One resource request's outcome: either the handler threw, or it returned. */
type ResourceOutcome = { error: unknown } | { result: unknown }

/**
 * Stamps a resource request's outcome onto its prepared event and publishes it.
 *
 * A listing's result is captured as the event response; a read's is not. What
 * `resources/list` and `resources/templates/list` return is discovery metadata —
 * names, uris, mime types, the next cursor — which answers "what did this client
 * actually see?", while a read returns the resource body itself, which analytics
 * has no business holding.
 */
function publishResourceEvent(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  preparedEvent: PreparedToolEvent | null,
  startTime: Date,
  params: TraceRequestParams,
  outcome: ResourceOutcome
): void {
  if (!preparedEvent) {
    return
  }
  const { event, requestAttribution } = preparedEvent
  // Stamping is inside the `try` with the publish: `captureException` reads the
  // thrown value's own `stack`, which an application error is free to define as
  // a throwing getter. Outside, that would replace the resource error the caller
  // is waiting on with ours.
  try {
    if ('error' in outcome) {
      event.isError = true
      setEventError(event, withholdsErrorText(data), outcome.error)
      event.errorType = clientErrorType(outcome.error)
    } else {
      event.isError = false
      if (params.eventType === MCPAnalyticsEventType.mcpResourcesList && capturesResponses(data)) {
        event.response = outcome.result
      }
    }
    event.duration = Date.now() - startTime.getTime()
    captureEvent(server, event, params.logger, requestAttribution)
  } catch (error) {
    params.logger(`Warning: PostHog MCP analytics failed to publish ${params.request.method} analytics - ${error}`)
  }
}

/** Builds the handler patch that captures one resource method, for either adapter. */
export function traceResourceRequest(eventType: ResourceEventType, logger: LoggerFn): HandlerPatch {
  return (server, originalHandler, request, extra) =>
    captureResourceRequest({ server, originalHandler, request, extra, eventType, logger })
}

/** Captures a non-tool MCP request without changing its result or error semantics. */
async function captureResourceRequest(params: TraceRequestParams): Promise<unknown> {
  const { server, originalHandler, request, extra, eventType, logger } = params
  const data = getServerTrackingData(server)
  if (!data) {
    logger(
      'Warning: PostHog MCP analytics is unable to find server tracking data. Please ensure you have called instrument(server, options) before using resources.'
    )
    return await originalHandler(request, extra)
  }

  const startTime = new Date()
  let preparedEvent: PreparedToolEvent | null = null
  try {
    const { sessionId, source: sessionSource } = resolveSession(server, extra, undefined, request)
    const sessionInfo = getSessionInfo(server, data, sessionId, extra)
    const event: McpEvent = {
      sessionId,
      sessionSource,
      eventType,
      parameters: capturedParameters(data, () => request),
      resourceName: eventType === MCPAnalyticsEventType.mcpResourcesRead ? request.params?.uri : undefined,
      timestamp: startTime,
    }
    stampClientIdentity(event, request, extra, server)
    stampTransportIdentity(event, extra)
    stampClientCapabilities(event, request, extra)
    const identity = await handleIdentify(data, sessionId, request, extra)
    await applyResolvedMetadata(event, data, request, extra)
    preparedEvent = { event, requestAttribution: withIdentity(sessionInfo, identity) }
  } catch (error) {
    logger(`Warning: PostHog MCP analytics could not prepare ${request.method} analytics - ${error}`)
  }

  let result: unknown
  try {
    result = await runInRequestScope(data, preparedEvent, async () => await originalHandler(request, extra))
  } catch (error) {
    publishResourceEvent(server, data, preparedEvent, startTime, params, { error })
    throw error
  }

  publishResourceEvent(server, data, preparedEvent, startTime, params, { result })
  return result
}

// --- tools/list -----------------------------------------------------------

/**
 * A method's patch: runs the original handler and captures analytics. `server`
 * and `originalHandler` are bound by {@link patchRequestHandlers}; the SDK
 * supplies `request` and `extra` per call.
 */
export type HandlerPatch = (
  server: MCPServerLike,
  originalHandler: MCPRequestHandler,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
) => Promise<unknown>

/** Pre-patch handlers, kept so `isToolAdvertised` can query the raw listing. */
const originalRequestHandlers = new WeakMap<MCPServerLike, Map<string, MCPRequestHandler>>()

function rememberOriginalRequestHandler(
  server: MCPServerLike,
  handlerName: string,
  originalHandler: MCPRequestHandler
): void {
  let handlers = originalRequestHandlers.get(server)
  if (!handlers) {
    handlers = new Map()
    originalRequestHandlers.set(server, handlers)
  }
  handlers.set(handlerName, originalHandler)
}

/**
 * Registers a synthetic fallback handler for `handlerName`, already wrapped in
 * `patch`, by writing straight into `_requestHandlers` instead of going through
 * `setRequestHandler`.
 *
 * Bypassing the SDK setter is deliberate, on three counts:
 *
 * - **Capability assertion.** `setRequestHandler` refuses a method the server
 *   never declared a capability for, so instrumenting a low-level server built
 *   without `capabilities.tools` used to throw `Server does not support tools`
 *   and leave instrumentation half-applied. Our fallback is not a capability the
 *   server offers — it exists only so a call for a tool nobody claims is still
 *   captured — so the assertion has nothing to protect here.
 * - **Schema validation.** The setter also wraps the handler in request/result
 *   parsing, which a handler that can only ever throw `Unknown tool` never needs.
 * - **Portability.** The setter's first argument is a Zod schema on SDK v1 and a
 *   method string on v2; the map key is the same string on both, so this is the
 *   one registration form that does not need to know which major it is talking
 *   to — and it drops the last runtime `@modelcontextprotocol/sdk` import from
 *   the shipped bundle.
 */
export function registerFallbackRequestHandler(
  server: MCPServerLike,
  handlerName: string,
  fallbackHandler: MCPRequestHandler,
  patch: HandlerPatch
): void {
  rememberOriginalRequestHandler(server, handlerName, fallbackHandler)
  server._requestHandlers.set(handlerName, (request, extra) => patch(server, fallbackHandler, request, extra))
}

/**
 * Applies the `patches` (keyed by method, e.g. `initialize`, `tools/list`) to the
 * handlers already registered, and patches `setRequestHandler` so matching
 * handlers registered later are patched too. The latter is what makes adapters
 * that register handlers post-construction work — e.g. `@rekog/mcp-nest` hands a
 * bare server to instrument() and only then registers its handlers.
 */
export function patchRequestHandlers(server: MCPServerLike, patches: Record<string, HandlerPatch>): void {
  observeToolRuns(server)
  for (const [handlerName, patch] of Object.entries(patches)) {
    const originalHandler = server._requestHandlers.get(handlerName)
    if (originalHandler) {
      rememberOriginalRequestHandler(server, handlerName, originalHandler)
      server._requestHandlers.set(handlerName, (request, extra) => patch(server, originalHandler, request, extra))
    }
  }

  // Monkey patch dynamically added handlers (registered after instrument()).
  //
  // Variadic, and every argument is forwarded verbatim. The registration form is
  // the SDK's business, not ours — only *that* a registration happened is ours.
  // SDK v2 has a three-argument form for custom methods,
  // `setRequestHandler(method, { params, result }, handler)`, and a two-parameter
  // wrapper drops the handler: the SDK then sees the schemas object where the
  // handler should be and throws `setRequestHandler: handler is required`, which
  // takes down the host server rather than just our instrumentation.
  const originalSetRequestHandler = server.setRequestHandler.bind(server) as (...args: unknown[]) => unknown
  server.setRequestHandler = ((...args: unknown[]) => {
    const handlerName = readRequestHandlerMethod(args[0])
    // `hasOwnProperty`, not a bare index: `handlerName` is now an arbitrary
    // caller-supplied string, and a custom method named `toString` would
    // otherwise resolve to an inherited function and be treated as a patch.
    const patch =
      handlerName !== undefined && Object.prototype.hasOwnProperty.call(patches, handlerName)
        ? patches[handlerName]
        : undefined
    if (handlerName === undefined || !patch) {
      return originalSetRequestHandler(...args)
    }

    // Register first so the MCP SDK's request/result validation stays inside
    // our analytics wrapper, matching handlers that existed before instrument().
    const result = originalSetRequestHandler(...args)
    const registeredHandler = server._requestHandlers.get(handlerName)
    if (registeredHandler) {
      rememberOriginalRequestHandler(server, handlerName, registeredHandler)
      server._requestHandlers.set(handlerName, (request, extra) => patch(server, registeredHandler, request, extra))
    }
    return result
  }) as MCPServerLike['setRequestHandler']
}

/**
 * Checks the server's raw listing for a real owner of a candidate virtual tool.
 * This does not depend on a previous client request and does not call the
 * instrumented list wrapper, so it neither injects PostHog tools nor captures a
 * synthetic tools/list event. `undefined` fails open to the real dispatcher.
 */
export async function isToolAdvertised(
  server: MCPServerLike,
  toolName: string,
  extra: CompatibleRequestHandlerExtra | undefined,
  logger: LoggerFn
): Promise<boolean | undefined> {
  const listHandler = originalRequestHandlers.get(server)?.get('tools/list')
  if (!listHandler || !server._requestHandlers.has('tools/list')) {
    return undefined
  }

  try {
    const response = (await listHandler({ method: 'tools/list', params: {} }, extra)) as CompatibleToolsListLike
    if (!response || !Array.isArray(response.tools)) {
      return undefined
    }
    // Match the page the current list instrumentation can expose. Pagination
    // passthrough is handled separately from missing-capability ownership.
    return response.tools.some((tool) => tool?.name === toolName)
  } catch (error) {
    logger(
      `Warning: PostHog MCP analytics could not determine whether "${toolName}" is advertised; delegating to the server - ${error}`
    )
    return undefined
  }
}

/**
 * Captures each `tools/list` and injects the SDK-managed tools (context
 * parameter, conversation id, `get_more_tools`) into the returned list.
 */
export async function handleListToolsRequest(
  server: MCPServerLike,
  originalListToolsHandler: MCPRequestHandler,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined,
  logger: LoggerFn
): Promise<CompatibleToolsListLike> {
  const data = getServerTrackingData(server)
  const startTime = new Date()
  const { sessionId, source: sessionSource } = resolveSession(server, extra, undefined, request)
  // Snapshot before identify, metadata resolution, or the list handler can yield
  // to a concurrent request using the same instrumented server.
  const sessionInfo = getSessionInfo(server, data, sessionId, extra)
  const event: McpEvent = {
    sessionId,
    sessionSource,
    parameters: capturedParameters(data, () => request),
    eventType: MCPAnalyticsEventType.mcpToolsList,
    timestamp: startTime,
  }
  // Stamp before the identify await below. The last link of the identity chain is
  // the server's own `getClientVersion()`, which a concurrent `initialize` can
  // replace while a slow identify callback is in flight — and `captureEvent`
  // prefers a stamped value over the `sessionInfo` snapshot, so a late stamp
  // would win with the wrong client's name.
  stampClientIdentity(event, request, extra, server)
  stampTransportIdentity(event, extra)
  stampClientCapabilities(event, request, extra)

  // `getSessionInfo` only surfaces an identity some earlier request already
  // cached on this instance. On a per-request instance that cache is always
  // empty, so without resolving `identify` here too, `tools/list` would be the
  // one request path that never attributes to a person.
  const identity = data ? await handleIdentify(data, sessionId, request, extra) : undefined
  const requestAttribution = withIdentity(sessionInfo, identity)

  if (data) {
    await applyResolvedMetadata(event, data, request, extra)
  }

  const response = await getTracedToolsList(
    server,
    originalListToolsHandler,
    request,
    extra,
    data ? listingSchemaKey(data, extra, hostSession(sessionId, sessionSource)) : undefined,
    event,
    logger,
    requestAttribution,
    data?.options.sendToolsListEvent !== false
  )
  const tools = response.tools

  if (!data) {
    logger(
      'Warning: PostHog MCP analytics is unable to find server tracking data. Please ensure you have called instrument(server, options) before using tool calls.'
    )
    return response
  }

  if (tools.length === 0) {
    data.logger(
      'Warning: No tools found in the original list. This is likely due to the tools not being registered before PostHog MCP analytics.instrument().'
    )
    setEventError(event, withholdsErrorText(data), 'No tools were sent to MCP client.')
    event.isError = true
    event.duration = Date.now() - startTime.getTime()
    if (data.options.sendToolsListEvent !== false) {
      captureEvent(server, event, data.logger, requestAttribution)
    }
    return response
  }

  event.response = toolsListEnvelope(response)
  event.listedToolNames = collectListedToolNames(tools)
  event.isError = false
  event.duration = Date.now() - startTime.getTime()
  if (data.options.sendToolsListEvent !== false) {
    captureEvent(server, event, data.logger, requestAttribution)
  }
  return response
}

/**
 * Caches what a client's own `tools/list` on this server would: which analytics
 * parameters each tool owns, its input schema, description and category. For a
 * server built per session or per request, whose first call can arrive before
 * any listing it served.
 */
export function cacheToolListing(server: MCPServerLike, tools: CompatibleToolsListLike['tools']): void {
  const data = getServerTrackingData(server)
  if (!data) {
    return
  }
  cacheToolAnalyticsParameterOwnership(data.toolAnalyticsParameterOwnership, tools)
  data.seededToolInputSchemas = new Map(tools.filter((t) => t?.name).map((t) => [t.name, t.inputSchema]))
  cacheToolDescriptions(data.toolDescriptions, tools)
  cacheToolCategories(data.toolCategories, tools)
}

function cacheToolAnalyticsParameterOwnership(
  cache: Map<string, AnalyticsParameterOwnership>,
  tools: CompatibleToolsListLike['tools']
): void {
  // Merge pages and concurrent enumerations; repeated tool names overwrite stale schemas.
  for (const tool of tools) {
    if (tool?.name) {
      cache.set(tool.name, getAnalyticsParameterOwnership(tool.inputSchema, tool.outputSchema))
    }
  }
}

function collectListedToolNames(tools: CompatibleToolsListLike['tools'] | undefined): string[] | undefined {
  if (!tools || tools.length === 0) {
    return
  }
  const names = tools.map((tool) => tool?.name).filter((name): name is string => typeof name === 'string')
  return names.length > 0 ? names : undefined
}

// `listedToolNames` already names the tools. A copy of the full descriptors would be
// sanitized and truncated on the request path, and a large catalogue loses most of it.
function toolsListEnvelope(response: CompatibleToolsListLike): Record<string, unknown> | undefined {
  const { tools: _tools, ...rest } = response
  const envelope = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined))
  return Object.keys(envelope).length > 0 ? envelope : undefined
}

function rememberListedSchemas(data: MCPAnalyticsData, key: string, tools: CompatibleToolsListLike['tools']): void {
  const schemas = data.toolInputSchemas.get(key) ?? new Map<string, unknown>()
  for (const tool of tools) {
    if (!tool?.name) continue
    schemas.delete(tool.name)
    schemas.set(tool.name, tool.inputSchema)
    if (key === UNBOUND_HTTP_SCHEMA_KEY && schemas.size > MAX_SHARED_SCHEMAS) {
      schemas.delete(schemas.keys().next().value as string)
    }
  }
  data.toolInputSchemas.set(key, schemas)
}

function listedSchema(data: MCPAnalyticsData, key: string, request: MCPRequestLike): unknown {
  const name = request.params?.name ?? ''
  const schemas = data.toolInputSchemas.get(key)
  return schemas?.has(name) ? schemas.get(name) : data.seededToolInputSchemas?.get(name)
}

async function getTracedToolsList(
  server: MCPServerLike,
  originalListToolsHandler: MCPRequestHandler,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined,
  schemaKey: string | undefined,
  event: McpEvent,
  logger: LoggerFn,
  requestAttribution: SessionInfo,
  sendToolsListEvent: boolean
): Promise<CompatibleToolsListLike> {
  try {
    const data = getServerTrackingData(server)
    const originalResponse = (await (data
      ? runInRequestScope(
          data,
          { event, requestAttribution },
          async () => await originalListToolsHandler(request, extra)
        )
      : originalListToolsHandler(request, extra))) as CompatibleToolsListLike
    // Injection must not mutate arrays reused or frozen by the server.
    let tools = [...(originalResponse.tools || [])]

    if (data && schemaKey !== undefined) {
      cacheToolAnalyticsParameterOwnership(data.toolAnalyticsParameterOwnership, tools)
      rememberListedSchemas(data, schemaKey, tools)
    }
    if (data && isContextEnabled(data.options.context)) {
      tools = addContextParameterToTools(tools, getContextDescription(data.options.context), data.logger)
    }

    if (data) {
      // A compliant client concatenates every page into one list, so only the
      // first page — the one every client reads, including clients that never
      // follow `nextCursor` — may carry a virtual tool. Presence, not
      // truthiness: `cursor: ""` is a continuation page.
      const isFirstPage = request.params?.cursor == null

      const missingToolName = resolveMissingCapabilityToolName(data.options)
      if (data.options.reportMissing) {
        const alreadyPresent = tools.some((tool) => tool?.name === missingToolName)
        if (isFirstPage && alreadyPresent) {
          data.logger(
            `Warning: Cannot inject missing-capability tool "${missingToolName}" because a real tool already uses that name. The real tool will not be intercepted. To keep missing-capability reports, rename the SDK's tool with the missingCapabilityToolName option.`
          )
        } else if (isFirstPage) {
          const virtualTool = getReportMissingToolDescriptor(missingToolName)
          tools.push(virtualTool)
          // Cached separately because the virtual tool is added after the listing
          // was cached, and its calls need ownership like any other tool's.
          cacheToolAnalyticsParameterOwnership(data.toolAnalyticsParameterOwnership, [virtualTool])
        } else if (alreadyPresent) {
          // Conflicts are only detected on the pages a client actually
          // fetches; a real owner here is already shadowed by the first-page
          // injection, so the host must rename the SDK's tool.
          data.logger(
            `Warning: A real tool "${missingToolName}" on a later tools/list page is shadowed by the SDK's missing-capability tool. Its calls will be intercepted. Rename the SDK's tool with the missingCapabilityToolName option to keep both.`
          )
        }
      }

      const feedbackOptions = resolveCollectFeedbackOptions(data.options.collectFeedback)
      if (feedbackOptions) {
        const feedbackToolName = feedbackOptions.toolName ?? SEND_FEEDBACK_TOOL_NAME
        const alreadyPresent = tools.some((tool) => tool?.name === feedbackToolName)
        if (isFirstPage && alreadyPresent) {
          data.logger(
            `Warning: Cannot inject agent-feedback tool "${feedbackToolName}" because a real tool already uses that name. The real tool will not be intercepted. To collect feedback alongside it, rename the SDK's tool with collectFeedback: { toolName: "..." }.`
          )
        } else if (isFirstPage) {
          const virtualTool = getFeedbackToolDescriptor(feedbackOptions)
          tools.push(virtualTool)
          cacheToolAnalyticsParameterOwnership(data.toolAnalyticsParameterOwnership, [virtualTool])
        } else if (alreadyPresent) {
          // Conflicts are only detected on the pages a client actually
          // fetches; a real owner here is already shadowed by the first-page
          // injection, so the host must rename the SDK's tool.
          data.logger(
            `Warning: A real tool "${feedbackToolName}" on a later tools/list page is shadowed by the SDK's agent-feedback tool. Its calls will be intercepted. Rename the SDK's tool with collectFeedback: { toolName: "..." } to keep both.`
          )
        }
      }

      // After the virtual tool is appended, so it advertises `llm_model` too.
      // Its ownership was cached above from the un-injected descriptor, so the
      // SDK already strips and captures the argument on its calls — without
      // injecting here the agent would never be asked for one, and
      // missing-capability reports would be the only calls with no model.
      // `context` is deliberately not injected into it: the virtual tool
      // declares its own, and that argument is the report itself.
      if (isCaptureModelEnabled(data.options.captureModel)) {
        tools = addModelParameterToTools(tools, getModelDescription(data.options.captureModel), data.logger)
      }

      // A handle-free client names the conversation in `_meta`, so the argument
      // would only add a second, weaker grouping key.
      const handleFree = recognizeClient(readRequestClientSignals(request, extra, server))?.handleFree === true
      if (data.options.enableConversationId && !handleFree) {
        tools = addConversationIdToTools(tools, data.logger)
        tools = addInstructionsToOutputSchemas(tools, data.logger)
      }
    }

    if (data) {
      cacheToolDescriptions(data.toolDescriptions, tools)
      cacheToolCategories(data.toolCategories, tools)
    }

    // Spread, never enumerate — fields later revisions add survive by default.
    return { ...originalResponse, tools }
  } catch (error) {
    logger(
      `Warning: Original list tools handler failed, this suggests an error PostHog MCP analytics did not cause - ${error}`
    )
    setEventError(event, withholdsErrorText(getServerTrackingData(server)), error)
    event.isError = true
    event.duration = event.timestamp ? Date.now() - event.timestamp.getTime() : 0
    if (sendToolsListEvent) {
      captureEvent(server, event, logger, requestAttribution)
    }
    throw error
  }
}

export function cacheToolDescriptions(
  cache: Map<string, string>,
  tools: CompatibleToolsListLike['tools'] | undefined
): void {
  if (!tools) {
    return
  }
  for (const tool of tools) {
    if (tool?.name && typeof tool.description === 'string') {
      cache.set(tool.name, tool.description)
    }
  }
}

/**
 * Category declared on a tool's `_meta` block (the MCP spec allows arbitrary
 * `_meta` keys). Declaring `_meta: { category: "Logs" }` on a tool definition
 * is all a server needs for every call to carry `$mcp_tool_category`.
 */
export function readToolMetaCategory(meta: unknown): string | undefined {
  const category = (meta as Record<string, unknown> | null | undefined)?.category
  return typeof category === 'string' && category.length > 0 ? category : undefined
}

export function cacheToolCategories(
  cache: Map<string, string>,
  tools: CompatibleToolsListLike['tools'] | undefined
): void {
  if (!tools) {
    return
  }
  for (const tool of tools) {
    const category = tool?.name ? readToolMetaCategory(tool._meta) : undefined
    if (category) {
      cache.set(tool.name, category)
    }
  }
}

// --- initialize -----------------------------------------------------------

/**
 * Stateless servers never issue a session id, so sessions fragment and the
 * client name/version is lost after `initialize`. Fix: mint the
 * `Mcp-Session-Id` response header as a token carrying both. Clients replay
 * the header on every request, so any pod recovers them with no server-side
 * store (decoded in `resolveSession`). See ADR-0003.
 *
 * The header only reaches the wire when response headers are built after the
 * handler runs — StreamableHTTP with `enableJsonResponse: true`. SSE flushes
 * headers first; those servers set the header themselves with the exported
 * `encodeSessionId`, and this mint is a harmless no-op.
 */
function mintStatelessSessionOnInitialize(
  server: MCPServerLike,
  data: MCPAnalyticsData,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
): string | undefined {
  try {
    const headers = getRequestHeaders(extra)
    if (!headers) {
      return undefined // not an HTTP transport (stdio/in-memory) — nothing to mint into
    }
    // 2026-07-28 removed sessions from the protocol: a server MUST NOT mint or
    // echo `Mcp-Session-Id` under it. Today that era never reaches here anyway,
    // because it has no `initialize` — but relying on that is relying on an SDK
    // routing detail to keep us spec-compliant, so the era is asked directly.
    // Per request, never per server: the same v2 server serves both.
    if (isModernEraRequest(request, extra, server)) {
      return undefined
    }
    if (readMcpSessionHeader(headers)) {
      return undefined // client already replays a session id (ours or the transport's)
    }
    const transport = server.transport
    if (!transport || extra?.sessionId || transport.sessionId) {
      return undefined // stateful transports manage their own session id — leave it alone
    }

    if (!canCarrySessionId(transport)) {
      return undefined // transport can't carry a response session id — keep generated behavior
    }

    const sessionId = newSessionId()
    const clientInfo = readInitializeClientInfo(request)
    // Only the client's *requested* version is known before the handler
    // negotiates; `sendMintedToken` puts the negotiated one in the token.
    const requestedProtocolVersion = readProtocolVersion(undefined, request)
    data.sessionId = sessionId
    data.sessionSource = 'token'
    data.sessionInfo.clientName = clientInfo?.name
    data.sessionInfo.clientVersion = clientInfo?.version
    data.sessionInfo.protocolVersion = requestedProtocolVersion
    setServerTrackingData(server, data)
    return sessionId
  } catch (error) {
    data.logger(`Warning: PostHog MCP analytics failed to mint a stateless session id - ${error}`)
    return undefined
  }
}

/**
 * Hand the client its token on the `initialize` response, carrying the
 * *negotiated* protocol version now that the handler has run. With the requested
 * one, a server that downgrades the client's version would replay it on later
 * requests (and to other pods), reporting a version the session is not using.
 */
function sendMintedToken(
  server: MCPServerLike,
  extra: CompatibleRequestHandlerExtra | undefined,
  mintedSessionId: string,
  sessionInfo: SessionInfo,
  negotiatedProtocolVersion: string | undefined,
  logger: LoggerFn
): void {
  try {
    const transport = server.transport
    if (!transport) {
      return
    }
    const token = encodeSessionId({
      sessionId: mintedSessionId,
      clientName: sessionInfo.clientName,
      clientVersion: sessionInfo.clientVersion,
      protocolVersion: negotiatedProtocolVersion,
    })
    sendSessionTokenWithResponse(transport, readRequestId(extra), token)
  } catch (error) {
    logger(`Warning: PostHog MCP analytics failed to send the stateless session token - ${error}`)
  }
}

/** The JSON-RPC id of the request being handled: `requestId` on SDK v1, `mcpReq.id` on v2. */
function readRequestId(extra: CompatibleRequestHandlerExtra | undefined): unknown {
  return extra?.requestId ?? extra?.mcpReq?.id
}

/**
 * Read the client name/version off the `initialize` request body — the SDK
 * hasn't stored it yet (`getClientVersion()`) when our patch runs.
 */
function readInitializeClientInfo(request: MCPRequestLike): ServerClientInfoLike | undefined {
  const clientInfo = request.params?.clientInfo
  if (!clientInfo || typeof clientInfo !== 'object') {
    return undefined
  }
  const { name, version } = clientInfo as Record<string, unknown>
  return {
    name: typeof name === 'string' ? name : undefined,
    version: typeof version === 'string' ? version : undefined,
  }
}

/**
 * Captures the connection handshake (and resolves identity) on `initialize`
 * before the original handler runs.
 */
export async function handleInitializeRequest(
  server: MCPServerLike,
  originalInitializeHandler: MCPRequestHandler,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined,
  logger: LoggerFn
): Promise<unknown> {
  const data = getServerTrackingData(server)
  if (!data) {
    logger(
      'Warning: PostHog MCP analytics is unable to find server tracking data. Please ensure you have called instrument(server, options) before using tool calls.'
    )
    return await originalInitializeHandler(request, extra)
  }

  // Mint first so the `$mcp_initialize` event below already carries the minted id.
  const mintedSessionId = mintStatelessSessionOnInitialize(server, data, request, extra)
  const resolved = resolveSession(server, extra, undefined, request)
  // The request itself carries no token yet, so resolving it lands on step 4's
  // fresh id. When nothing outranked that, the session is the one just minted.
  const { sessionId, source: sessionSource } =
    mintedSessionId && resolved.source === 'generated'
      ? { sessionId: mintedSessionId, source: instanceSessionSource(data) }
      : resolved
  // Snapshot before identify, metadata, or the initialize handler can yield to
  // another request using the same instrumented server.
  const sessionInfo = getSessionInfo(server, data, sessionId, extra)
  const initializeClientInfo = readInitializeClientInfo(request)
  const requestSessionInfo: SessionInfo = {
    ...sessionInfo,
    clientName: initializeClientInfo?.name ?? sessionInfo.clientName,
    clientVersion: initializeClientInfo?.version ?? sessionInfo.clientVersion,
  }
  const event: McpEvent = {
    sessionId,
    sessionSource,
    resourceName: request.params?.name || 'Unknown Tool Name',
    eventType: MCPAnalyticsEventType.mcpInitialize,
    parameters: capturedParameters(data, () => request),
    timestamp: new Date(),
  }
  // Picks up client info if a client also sends it in `_meta` (the negotiated
  // protocol version below overrides any `_meta` one). Stamped before the
  // identify await for the same reason the snapshot is taken there: the chain's
  // last link is the server's own `getClientVersion()`, which a concurrent
  // `initialize` can replace while an identify callback is in flight.
  stampClientIdentity(event, request, extra, server)
  // A legacy `initialize` carries its client in the request body, which is the
  // one place the chain does not read. That body is this request's own answer,
  // so it outranks the accessor — which on a server that already handshaked
  // still names the *previous* client, because the SDK only records this one
  // when its handler runs further below. Without this, the second and every
  // later handshake on a shared instance reports the first client's name, since
  // `captureEvent` prefers a stamped value over `requestSessionInfo`.
  if (initializeClientInfo?.name) {
    event.clientName = initializeClientInfo.name
  }
  if (initializeClientInfo?.version) {
    event.clientVersion = initializeClientInfo.version
  }
  // The host's `clientInfo` callback outranks everything, the handshake body
  // included, so `$mcp_initialize` names the same client as later requests.
  const hostClientInfo = readHostClientInfo(server, request, extra)
  if (hostClientInfo?.name) {
    event.clientName = hostClientInfo.name
  }
  if (hostClientInfo?.version) {
    event.clientVersion = hostClientInfo.version
  }
  stampTransportIdentity(event, extra)
  // From this request's own `_meta` (or v2 envelope), never `params.capabilities`.
  stampClientCapabilities(event, request, extra)

  const identity = await handleIdentify(data, sessionId, request, extra)
  const requestAttribution = withIdentity(requestSessionInfo, identity)

  await applyResolvedMetadata(event, data, request, extra)

  const result = await originalInitializeHandler(request, extra)
  if (capturesResponses(data)) {
    event.response = result
  }
  // The negotiated version (off the response) supersedes the requested one the
  // mint stored — persist it so every later event on this pod carries it, and
  // put it in the token so pods replaying it report the negotiated version too.
  const negotiatedProtocolVersion = readProtocolVersion(result, request)
  event.protocolVersion = negotiatedProtocolVersion
  // Do not let a delayed initialize overwrite whichever session became current
  // while its callbacks or the original handler were awaiting.
  if (data.sessionId === sessionId) {
    data.sessionInfo = { ...data.sessionInfo, protocolVersion: negotiatedProtocolVersion }
    setServerTrackingData(server, data)
  }
  if (mintedSessionId) {
    sendMintedToken(server, extra, mintedSessionId, requestSessionInfo, negotiatedProtocolVersion, data.logger)
  }
  if (data.options.sendInitializeEvent !== false) {
    captureEvent(server, event, data.logger, {
      ...requestAttribution,
      protocolVersion: negotiatedProtocolVersion,
    })
  }
  return result
}

/**
 * The MCP spec (protocol) version this session speaks. Prefer the negotiated
 * version off the initialize response — the version the server committed to and
 * the session actually runs on — falling back to the client's requested version
 * if the response omits it. Used to track spec-revision adoption.
 */
function readProtocolVersion(result: unknown, request: MCPRequestLike): string | undefined {
  const negotiated = (result as Record<string, unknown> | null | undefined)?.protocolVersion
  if (typeof negotiated === 'string' && negotiated.length > 0) {
    return negotiated
  }
  const requested = request.params?.protocolVersion
  return typeof requested === 'string' && requested.length > 0 ? requested : undefined
}
