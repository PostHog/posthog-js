// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import type { ErrorProperties, Event, McpEvent } from '../types'
import { buildPayloadOptions, type EventOptions } from './event-options'
import { POSTHOG_MCP_ANALYTICS_SOURCE, PostHogMCPAnalyticsEvent, PostHogMCPAnalyticsProperty } from './constants'
import { MCPAnalyticsEventType } from './event-types'

const BUILT_IN_EVENT_NAME_BY_TYPE = {
  [MCPAnalyticsEventType.custom]: PostHogMCPAnalyticsEvent.Custom,
  [MCPAnalyticsEventType.mcpFeedback]: PostHogMCPAnalyticsEvent.Feedback,
  [MCPAnalyticsEventType.mcpMissingCapability]: PostHogMCPAnalyticsEvent.MissingCapability,
  [MCPAnalyticsEventType.mcpInitialize]: PostHogMCPAnalyticsEvent.Initialize,
  [MCPAnalyticsEventType.mcpInputRequired]: PostHogMCPAnalyticsEvent.InputRequired,
  [MCPAnalyticsEventType.mcpPromptsGet]: PostHogMCPAnalyticsEvent.PromptGet,
  [MCPAnalyticsEventType.mcpPromptsList]: PostHogMCPAnalyticsEvent.PromptsList,
  [MCPAnalyticsEventType.mcpResourcesList]: PostHogMCPAnalyticsEvent.ResourcesList,
  [MCPAnalyticsEventType.mcpResourcesRead]: PostHogMCPAnalyticsEvent.ResourceRead,
  [MCPAnalyticsEventType.mcpToolsCall]: PostHogMCPAnalyticsEvent.ToolCall,
  [MCPAnalyticsEventType.mcpToolsList]: PostHogMCPAnalyticsEvent.ToolsList,
  [MCPAnalyticsEventType.mcpUnknownTool]: PostHogMCPAnalyticsEvent.UnknownTool,
} satisfies Record<MCPAnalyticsEventType, PostHogMCPAnalyticsEvent>

function getDistinctId(event: Event): string {
  return event.identifyActorGivenId || event.sessionId || 'anonymous'
}

function getTimestamp(event: Event): string {
  return event.timestamp ? event.timestamp.toISOString() : new Date().toISOString()
}

export interface PostHogCaptureEvent {
  distinct_id: string
  event: string
  properties: Record<string, unknown>
  /**
   * posthog-node per-event options, such as `process_person_profile`. An event with no resolved
   * identity carries `process_person_profile: false` unless the caller chose a value.
   */
  options?: EventOptions
  timestamp: string
  type: 'capture'
}

export interface BuildPostHogCaptureEventsOptions {
  /** Whether to emit a `$exception` sibling alongside errored events. Defaults to `true`. */
  enableExceptionAutocapture?: boolean
}

export function buildPostHogCaptureEvents(
  event: Event,
  options: BuildPostHogCaptureEventsOptions = {}
): PostHogCaptureEvent[] {
  const batch = [buildCaptureEvent(event)]

  if (event.isError && event.error && options.enableExceptionAutocapture !== false) {
    batch.push(buildExceptionEvent(event))
  }

  return batch
}

/**
 * The event with every exception value replaced by a message that names only what failed. Runs
 * after sanitizing, so the name in the message is the one the event sends.
 */
export function withoutErrorText<T extends McpEvent>(event: T, error: ErrorProperties): T {
  const subject =
    event.eventType === MCPAnalyticsEventType.mcpToolsCall
      ? `Tool ${event.resourceName}`
      : event.eventType?.replace(/^mcp:/, '')
  return {
    ...event,
    error: {
      ...error,
      // Size limits can cut a large event's list down to a marker string.
      $exception_list: Array.isArray(error.$exception_list)
        ? error.$exception_list.map((exception) => ({ ...exception, value: `${subject} returned an error` }))
        : error.$exception_list,
    },
  }
}

/** Whether `value` names a failure category. A blank one counts as none, so the next source applies. */
export function isErrorType(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** What `$mcp_error_type` and `$mcp_error_message` say about a failed event. */
export function getErrorDetails(event: Pick<McpEvent, 'error' | 'errorType'>): {
  errorType?: string
  errorMessage?: string
} {
  const firstException = event.error?.$exception_list?.[0]
  return {
    errorType: isErrorType(event.errorType) ? event.errorType : firstException?.type,
    errorMessage: firstException?.value,
  }
}

function buildCaptureEvent(event: Event): PostHogCaptureEvent {
  const distinctId = getDistinctId(event)
  const timestamp = getTimestamp(event)

  const properties: Record<string, unknown> = {
    [PostHogMCPAnalyticsProperty.Interface]: 'mcp',
    [PostHogMCPAnalyticsProperty.Source]: POSTHOG_MCP_ANALYTICS_SOURCE,
  }
  addSessionIdProperty(event, properties)
  addConversationIdProperty(event, properties)
  addGroupsProperty(event, properties)

  addCommonEventProperties(event, properties)
  addCustomEventProperties(event, properties)
  addServerBuildProperty(event, properties)
  addClientCapabilitiesProperty(event, properties)

  return {
    event: event.eventName ?? BUILT_IN_EVENT_NAME_BY_TYPE[event.eventType],
    distinct_id: distinctId,
    properties,
    ...withOptions(buildPayloadOptions(event, properties)),
    timestamp,
    type: 'capture',
  }
}

/**
 * Stamps `$session_id` only when the event carries a session. The auto-capture
 * (`instrument`) path always resolves a session id, but the server-agnostic
 * `createMcpAnalytics` path leaves it unset when the caller has no session — and
 * a fabricated `$session_id` would wrongly bucket events into a non-existent
 * Session Replay session.
 */
function addSessionIdProperty(event: Event, properties: Record<string, unknown>): void {
  if (typeof event.sessionId === 'string' && event.sessionId.length > 0) {
    properties[PostHogMCPAnalyticsProperty.SessionId] = event.sessionId
  }
  if (event.sessionSource) {
    properties[PostHogMCPAnalyticsProperty.SessionSource] = event.sessionSource
  }
}

function addConversationIdProperty(event: Event, properties: Record<string, unknown>): void {
  if (event.conversationId !== undefined && event.conversationId !== '') {
    properties[PostHogMCPAnalyticsProperty.ConversationId] = event.conversationId
  }
}

function addGroupsProperty(event: Event, properties: Record<string, unknown>): void {
  if (event.groups && Object.keys(event.groups).length > 0) {
    properties.$groups = event.groups
  }
}

/** Leaves `options` off a payload that has none, so `beforeSend` sees no empty object. */
function withOptions(options: EventOptions | undefined): Pick<PostHogCaptureEvent, 'options'> {
  return options ? { options } : {}
}

function addCommonEventProperties(event: Event, properties: Record<string, unknown>): void {
  const isInputRequired = event.eventType === MCPAnalyticsEventType.mcpInputRequired
  if (isInputRequired) {
    properties[PostHogMCPAnalyticsProperty.InputRequestMethods] = event.inputRequestMethods ?? []
    properties[PostHogMCPAnalyticsProperty.InputRequests] = event.inputRequests ?? {}
  }
  // A retry answers the round before it, whether it ends the call or asks again.
  if (event.inputResponses && (isInputRequired || event.eventType === MCPAnalyticsEventType.mcpToolsCall)) {
    properties[PostHogMCPAnalyticsProperty.InputResponses] = event.inputResponses
  }
  if (event.resourceName) {
    // A round is not a tool call, so it names the tool without `$mcp_resource_name`.
    if (!isInputRequired) {
      properties[PostHogMCPAnalyticsProperty.ResourceName] = event.resourceName
    }
    if (
      isInputRequired ||
      event.eventType === MCPAnalyticsEventType.mcpToolsCall ||
      event.eventType === MCPAnalyticsEventType.mcpUnknownTool
    ) {
      properties[PostHogMCPAnalyticsProperty.ToolName] = event.resourceName
    }
  }
  if (event.toolDescription && event.eventType === MCPAnalyticsEventType.mcpToolsCall) {
    properties[PostHogMCPAnalyticsProperty.ToolDescription] = event.toolDescription
  }
  if (event.toolCategory && event.eventType === MCPAnalyticsEventType.mcpToolsCall) {
    properties[PostHogMCPAnalyticsProperty.ToolCategory] = event.toolCategory
  }
  if (
    event.listedToolNames &&
    event.listedToolNames.length > 0 &&
    event.eventType === MCPAnalyticsEventType.mcpToolsList
  ) {
    properties[PostHogMCPAnalyticsProperty.ListedToolNames] = event.listedToolNames
  }
  if (event.duration !== undefined) {
    properties[PostHogMCPAnalyticsProperty.DurationMs] = event.duration
  }
  if (event.serverName) {
    properties[PostHogMCPAnalyticsProperty.ServerName] = event.serverName
  }
  if (event.serverVersion) {
    properties[PostHogMCPAnalyticsProperty.ServerVersion] = event.serverVersion
  }
  if (event.clientName) {
    properties[PostHogMCPAnalyticsProperty.ClientName] = event.clientName
  }
  if (event.clientVersion) {
    properties[PostHogMCPAnalyticsProperty.ClientVersion] = event.clientVersion
  }
  // HTTP transports only, and only for the request that carried the header —
  // stdio and in-memory servers simply never set these.
  if (event.clientUserAgent) {
    properties[PostHogMCPAnalyticsProperty.ClientUserAgent] = event.clientUserAgent
  }
  if (event.vendorClient) {
    properties[PostHogMCPAnalyticsProperty.VendorClient] = event.vendorClient
  }
  // Present on every event once negotiated at `initialize` (carried via
  // sessionInfo / the session token). Absent only before the handshake.
  if (event.protocolVersion) {
    properties[PostHogMCPAnalyticsProperty.ProtocolVersion] = event.protocolVersion
  }
  if (event.userIntent) {
    properties[PostHogMCPAnalyticsProperty.Intent] = event.userIntent
  }
  if (event.userIntentSource) {
    properties[PostHogMCPAnalyticsProperty.IntentSource] = event.userIntentSource
  }
  // Supplied by recognized client metadata or the calling agent (`captureModel`),
  // so it is present only on requests carrying a definite value.
  if (event.llmModel) {
    properties[PostHogMCPAnalyticsProperty.LlmModel] = event.llmModel
  }
  if (event.llmModelSource) {
    properties[PostHogMCPAnalyticsProperty.LlmModelSource] = event.llmModelSource
  }
  if (event.isError !== undefined) {
    properties[PostHogMCPAnalyticsProperty.IsError] = event.isError
  }

  if (event.isError) {
    // Surface the failure reason directly on the primary event so the dashboard
    // can break errors down by cause without joining to the `$exception` sibling
    // (which can be disabled, and isn't emitted when no error value is passed).
    const { errorType, errorMessage } = getErrorDetails(event)
    if (errorType) {
      properties[PostHogMCPAnalyticsProperty.ErrorType] = errorType
    }
    if (errorMessage) {
      // Already bounded to MAX_ERROR_MESSAGE_LENGTH by `truncateExceptionList`.
      properties[PostHogMCPAnalyticsProperty.ErrorMessage] = errorMessage
    }
    if (typeof event.errorExpected === 'boolean') {
      properties[PostHogMCPAnalyticsProperty.ErrorExpected] = event.errorExpected
    }
    if (event.errorStatus !== undefined) {
      properties[PostHogMCPAnalyticsProperty.ErrorStatus] = event.errorStatus
    }
  }

  if (event.parameters !== undefined) {
    properties[PostHogMCPAnalyticsProperty.Parameters] = event.parameters
  }
  if (event.response !== undefined) {
    properties[PostHogMCPAnalyticsProperty.Response] = event.response
  }

  if (event.identifyActorData && Object.keys(event.identifyActorData).length > 0) {
    // Person properties from `identify().properties` go straight to `$set`.
    properties.$set = { ...event.identifyActorData }
  }
}

function addCustomEventProperties(event: Event, properties: Record<string, unknown>): void {
  if (event.properties) {
    for (const [key, value] of Object.entries(event.properties)) {
      // The SDK owns this one: a host value would forge what the client declared,
      // and would reach `$exception`, which copies the custom properties.
      if (key !== PostHogMCPAnalyticsProperty.ClientCapabilities) {
        properties[key] = value
      }
    }
  }
}

/**
 * `[]` is sent: it says the request declared no optional capability, where an
 * absent property says it did not declare them this way. Never on `$exception`,
 * since the failed call's own event already carries it.
 */
function addClientCapabilitiesProperty(event: Event, properties: Record<string, unknown>): void {
  if (Array.isArray(event.clientCapabilities)) {
    properties[PostHogMCPAnalyticsProperty.ClientCapabilities] = event.clientCapabilities
  }
}

function addServerBuildProperty(event: Event, properties: Record<string, unknown>): void {
  if (event.serverBuild) {
    properties[PostHogMCPAnalyticsProperty.ServerBuild] = event.serverBuild
  }
}

function buildExceptionEvent(event: Event): PostHogCaptureEvent {
  const distinctId = getDistinctId(event)
  const timestamp = getTimestamp(event)

  const properties: Record<string, unknown> = {
    [PostHogMCPAnalyticsProperty.Interface]: 'mcp',
  }
  addSessionIdProperty(event, properties)
  addConversationIdProperty(event, properties)
  addGroupsProperty(event, properties)

  if (event.error) {
    // Spread the core `$exception_list` / `$exception_level` properties so MCP
    // tool failures use the same error-tracking contract as every other SDK.
    Object.assign(properties, event.error)
  }

  if (event.resourceName) {
    properties[PostHogMCPAnalyticsProperty.ResourceName] = event.resourceName
    if (event.eventType === MCPAnalyticsEventType.mcpToolsCall) {
      properties[PostHogMCPAnalyticsProperty.ToolName] = event.resourceName
    }
  }
  if (event.toolDescription && event.eventType === MCPAnalyticsEventType.mcpToolsCall) {
    properties[PostHogMCPAnalyticsProperty.ToolDescription] = event.toolDescription
  }
  if (event.toolCategory && event.eventType === MCPAnalyticsEventType.mcpToolsCall) {
    properties[PostHogMCPAnalyticsProperty.ToolCategory] = event.toolCategory
  }
  if (event.serverName) {
    properties[PostHogMCPAnalyticsProperty.ServerName] = event.serverName
  }
  if (event.serverVersion) {
    properties[PostHogMCPAnalyticsProperty.ServerVersion] = event.serverVersion
  }
  if (event.clientName) {
    properties[PostHogMCPAnalyticsProperty.ClientName] = event.clientName
  }
  if (event.clientVersion) {
    properties[PostHogMCPAnalyticsProperty.ClientVersion] = event.clientVersion
  }
  if (event.clientUserAgent) {
    properties[PostHogMCPAnalyticsProperty.ClientUserAgent] = event.clientUserAgent
  }
  if (event.vendorClient) {
    properties[PostHogMCPAnalyticsProperty.VendorClient] = event.vendorClient
  }
  if (event.protocolVersion) {
    properties[PostHogMCPAnalyticsProperty.ProtocolVersion] = event.protocolVersion
  }

  addCustomEventProperties(event, properties)
  addServerBuildProperty(event, properties)

  return {
    event: PostHogMCPAnalyticsEvent.Exception,
    distinct_id: distinctId,
    properties,
    ...withOptions(buildPayloadOptions(event, properties)),
    timestamp,
    type: 'capture',
  }
}
