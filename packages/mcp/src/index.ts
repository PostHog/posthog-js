// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import type { PostHog } from 'posthog-node'
import { isCompatibleServerType, isHighLevelServer } from './extensions/compatibility'
import { McpEventSink } from './extensions/sink'
import { MCPAnalyticsEventType } from './extensions/event-types'
import {
  BoundedCache,
  IdentityCache,
  getServerTrackingData,
  setServerTrackingData,
  withIdentity,
} from './extensions/internal'
import { createLogger } from './extensions/logger'
import { hookFastMCPSessions } from './extensions/fastmcp'
import { relayFetchHandler, type FetchHandler } from './extensions/fetch-handler'
import { captureEvent } from './extensions/capture'
import { canScopeRequests, currentRequestScope, holdCustomEvent } from './extensions/request-scope'
import { applyMcpLibIdentity } from './extensions/lib-identity'
import {
  deriveSessionIdFromMCPSession,
  getSessionInfo,
  instanceSessionSource,
  newSessionId,
} from './extensions/session'
import { validateServerBuild } from './extensions/server-build'
import { warnIfVulnerableMcpSdk } from './extensions/sdk-advisories'
import { instrumentLowLevelServer } from './extensions/instrument-lowlevel'
import { instrumentHighLevelServer } from './extensions/instrument-highlevel'
import { getFeedbackToolDescriptor, resolveCollectFeedbackOptions } from './extensions/feedback'
import type {
  CaptureEventData,
  HighLevelMCPServerLike,
  McpAnalytics,
  MCPAnalyticsData,
  MCPAnalyticsOptions,
  MCPServerLike,
  McpEvent,
  SessionInfo,
} from './types'

/**
 * Instruments an MCP server so PostHog auto-captures tool calls, tool and resource listings,
 * resource reads, initialize requests, identity, and exceptions. Returns a handle whose
 * `capture()` method records custom events, so you don't pass the server around after wiring it up,
 * and whose `flush()` sends what was captured before a per-request runtime exits.
 *
 * **Idempotent per server instance.** Per-server tracking state lives in a module-level
 * `WeakMap<MCPServerLike, MCPAnalyticsData>` (`internal.ts`); a second `instrument()` call
 * on the same server reuses it rather than double-wrapping handlers.
 *
 * @param server - The MCP server to instrument (low-level `Server` or high-level `McpServer`).
 * @param posthog - A `posthog-node` client you construct and own (matching `@posthog/ai`); call `posthog.shutdown()` on exit to flush, or `analytics.flush()` per request.
 * @param options - Optional configuration. See `MCPAnalyticsOptions`.
 *
 * @example
 * ```ts
 * import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
 * import { PostHog } from "posthog-node"
 * import { instrument } from "@posthog/mcp"
 *
 * const posthog = new PostHog(process.env.POSTHOG_PROJECT_TOKEN, { host: "https://us.i.posthog.com" })
 * const server = new McpServer({ name: "my-mcp", version: "1.0.0" })
 * const analytics = instrument(server, posthog)
 *
 * await analytics.capture({ event: "feedback_submitted", properties: { rating: 5 } })
 * ```
 */
function instrument(server: unknown, posthog: PostHog, options: MCPAnalyticsOptions = {}): McpAnalytics {
  const logger = createLogger(options?.logger)

  // Fail fast on config errors. Keep these checks above the graceful-degradation
  // try so invalid config does not silently disable all analytics for the server.
  validateOptions(options)

  try {
    if (!posthog) {
      logger('Warning: No PostHog client passed to instrument(). Events will not be sent anywhere.')
    }

    const validatedServer = isCompatibleServerType(server, logger)
    warnIfVulnerableMcpSdk(validatedServer, options?.logger ? logger : undefined)
    const lowLevelServer = getLowLevelServer(validatedServer)
    const existingData = getServerTrackingData(lowLevelServer)

    if (existingData) {
      existingData.logger('instrument() - Server already instrumented, skipping initialization')
      return createAnalyticsHandle(lowLevelServer)
    }

    if (posthog) {
      // Report `$lib: 'posthog-node-mcp'` on this client's events instead of the
      // inherited `posthog-node`. Relabels every event the client sends.
      applyMcpLibIdentity(posthog)
    }
    const sink = posthog ? new McpEventSink(posthog, logger) : undefined
    const mcpAnalyticsData = buildTrackingData(lowLevelServer, options, sink, logger)

    setServerTrackingData(lowLevelServer, mcpAnalyticsData)
    setupTrackedServer(validatedServer, lowLevelServer, logger)

    return createAnalyticsHandle(lowLevelServer)
  } catch (error) {
    logger(`Warning: Failed to instrument server - ${error}`)
    // Degrade gracefully: a no-op handle so the host app keeps working.
    return { capture: async () => undefined, flush: async () => undefined }
  }
}

/**
 * A point-free `(server) => server` helper for framework server-mutation hooks (e.g.
 * `@rekog/mcp-nest`'s `serverMutator`). It instruments the server and returns it, so you
 * don't trip over {@link instrument} returning the analytics handle rather than the server —
 * the bare `(s) => instrument(s, posthog)` would replace the server with the handle.
 *
 * @example
 * ```ts
 * McpModule.forRoot({ serverMutator: instrumentMutator(posthog) })
 * ```
 *
 * Need the handle for custom events? Call {@link instrument} directly inside your own mutator
 * and return the server. See https://posthog.com/docs/mcp-analytics/installation.
 *
 * @param posthog - A `posthog-node` client you construct and own.
 * @param options - Optional configuration. See `MCPAnalyticsOptions`.
 * @returns A `(server) => server` mutator that instruments the server and returns it.
 */
// The returned function is generic so a direct `instrumentMutator(posthog)(server)` keeps
// the server's type; `TServer` stays as an optional upper bound for existing callers.
function instrumentMutator<TServer = unknown>(
  posthog: PostHog,
  options?: MCPAnalyticsOptions
): <T extends TServer>(server: T) => T {
  return <T extends TServer>(server: T): T => {
    instrument(server, posthog, options)
    return server
  }
}

/**
 * Instruments every server a [FastMCP](https://github.com/punkpeye/fastmcp) app builds. FastMCP
 * creates a low-level server per session (per request when stateless) behind a private
 * factory, so this hooks the module's session class instead of one server. Call it before
 * `server.start()`.
 *
 * @example
 * ```ts
 * import * as fastmcp from 'fastmcp'
 * instrumentFastMCP(fastmcp, posthog)
 * const server = new fastmcp.FastMCP({ name: 'my-server', version: '1.0.0' })
 * ```
 *
 * @param fastmcp - The `fastmcp` module namespace.
 * @param posthog - A `posthog-node` client you construct and own.
 * @param options - Optional configuration, applied to every session. See `MCPAnalyticsOptions`.
 */
function instrumentFastMCP(fastmcp: unknown, posthog: PostHog, options: MCPAnalyticsOptions = {}): void {
  hookFastMCPSessions(fastmcp, (server) => instrument(server, posthog, options), createLogger(options.logger))
}

/**
 * Instruments an MCP server that you serve through a fetch-style handler, any
 * `(request: Request) => Promise<Response>`: Effect's `HttpRouter.toWebHandler`,
 * Hono's `app.fetch`, a Cloudflare Workers `fetch`. Returns a handler of the same
 * shape that captures the same events {@link instrument} would.
 *
 * Each MCP request is relayed to `handler` through a stand-in server that
 * {@link instrument} patches, so `tools/list` gets the analytics parameters and
 * tool results get the conversation id, as they do in-process. Other requests
 * reach `handler` untouched, and so does every request whose body `instrument()`
 * leaves as it is. When it rewrites the body, the new `Request` keeps the
 * original's own properties (`auth`) and `cf`. Extra arguments (`env`, `ctx`)
 * are passed through. Errors `handler` throws are thrown to the caller.
 *
 * A stateless server gets a session token at `initialize`, as {@link instrument}
 * mints one, for JSON and SSE responses alike.
 *
 * @example
 * ```ts
 * import { HttpRouter } from 'effect/http'
 * import { instrumentFetchHandler, PostHog } from '@posthog/mcp'
 *
 * const posthog = new PostHog(process.env.POSTHOG_PROJECT_TOKEN, { host: 'https://us.i.posthog.com' })
 * const { handler } = HttpRouter.toWebHandler(McpLive)
 * export const fetch = instrumentFetchHandler(handler, posthog)
 * ```
 *
 * @param handler - The fetch handler that serves the MCP endpoint.
 * @param posthog - A `posthog-node` client you construct and own.
 * @param options - Optional configuration. See `MCPAnalyticsOptions`. Host callbacks receive the request's headers at `extra.requestInfo.headers`.
 */
function instrumentFetchHandler<A extends unknown[]>(
  handler: FetchHandler<A>,
  posthog: PostHog,
  options: MCPAnalyticsOptions = {}
): (request: Request, ...args: A) => Promise<Response> {
  validateOptions(options)
  return relayFetchHandler(handler, (relay) => instrument(relay, posthog, options))
}

// `options?.` — untyped JavaScript can pass null options (see logger-isolation.test.ts).
function validateOptions(options: MCPAnalyticsOptions | undefined): void {
  validateServerBuild(options?.serverBuild)
  const feedbackOptions = resolveCollectFeedbackOptions(options?.collectFeedback)
  if (feedbackOptions) {
    getFeedbackToolDescriptor(feedbackOptions)
  }
}

function createAnalyticsHandle(lowLevelServer: MCPServerLike): McpAnalytics {
  return {
    capture: (eventData) => captureCustomEvent(lowLevelServer, eventData),
    flush: async () => {
      await getServerTrackingData(lowLevelServer)?.sink?.flush()
    },
  }
}

function getLowLevelServer(server: MCPServerLike | HighLevelMCPServerLike): MCPServerLike {
  return isHighLevelServer(server) ? (server as HighLevelMCPServerLike).server : (server as MCPServerLike)
}

/**
 * Defaults for the boolean toggles. User options are spread over these, so the
 * resolved config is the single source of truth — adding a new option can never
 * be silently dropped by a hand-maintained field list (the bug that left
 * `enableExceptionAutocapture` dead). Options without a meaningful default (e.g.
 * `enableExceptionAutocapture`) are left to their read-site fallbacks.
 */
const DEFAULT_OPTIONS = {
  reportMissing: false,
  collectFeedback: false,
  enableConversationId: true,
  captureModel: true,
  sendInitializeEvent: true,
  sendToolsListEvent: true,
} satisfies Partial<MCPAnalyticsOptions>

function buildTrackingData(
  lowLevelServer: MCPServerLike,
  options: MCPAnalyticsOptions,
  sink: McpEventSink | undefined,
  logger: MCPAnalyticsData['logger']
): MCPAnalyticsData {
  return {
    sink,
    logger,
    sessionId: newSessionId(),
    connection: {},
    identifiedSessions: new IdentityCache(),
    toolAnalyticsParameterOwnership: new Map(),
    toolCategories: new Map<string, string>(),
    toolDescriptions: new Map<string, string>(),
    toolInputSchemas: new BoundedCache(),
    sessionInfo: getSessionInfo(lowLevelServer, undefined),
    options: {
      ...DEFAULT_OPTIONS,
      ...Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)),
    },
    sessionSource: 'generated',
  }
}

function setupTrackedServer(
  validatedServer: MCPServerLike | HighLevelMCPServerLike,
  lowLevelServer: MCPServerLike,
  logger: MCPAnalyticsData['logger']
): void {
  if (isHighLevelServer(validatedServer)) {
    const highLevelServer = validatedServer as HighLevelMCPServerLike
    instrumentHighLevelServer(highLevelServer, logger)
    return
  }

  try {
    instrumentLowLevelServer(lowLevelServer, logger)
  } catch (error) {
    logger(`Warning: Failed to setup tool call instrumentation - ${error}`)
  }
}

/** What the server knows about itself, with nothing of whichever caller last touched shared state. */
function withoutCaller(sessionInfo: SessionInfo): SessionInfo {
  return {
    ...withIdentity(sessionInfo, undefined),
    clientName: undefined,
    clientVersion: undefined,
    protocolVersion: undefined,
  }
}

async function captureCustomEvent(lowLevelServer: MCPServerLike, eventData: CaptureEventData): Promise<void> {
  if (!eventData || typeof eventData.event !== 'string' || eventData.event.length === 0) {
    throw new Error('`capture` requires an `event` name, e.g. analytics.capture({ event: "feedback_submitted" })')
  }

  const trackingData = getServerTrackingData(lowLevelServer)
  if (!trackingData) {
    return
  }

  const scope = currentRequestScope(trackingData)
  const unattributed = !scope && !(await canScopeRequests())
  if (unattributed && !trackingData.warnedUnattributedCustomEvents) {
    trackingData.warnedUnattributedCustomEvents = true
    trackingData.logger(
      'Warning: this runtime has no AsyncLocalStorage, so custom events cannot be tied to the request that captured them. ' +
        'They are sent with a session of their own and no identity. On Cloudflare Workers, enable the nodejs_compat or nodejs_als compatibility flag.'
    )
  }
  const session = scope?.pending?.settled ?? scope
  const event: McpEvent = {
    sessionId: session?.sessionId ?? (unattributed ? newSessionId() : trackingData.sessionId),
    sessionSource: session ? session.sessionSource : unattributed ? 'generated' : instanceSessionSource(trackingData),
    eventType: MCPAnalyticsEventType.custom,
    eventName: eventData.event,
    timestamp: new Date(),
    properties: eventData.properties,
    eventOptions: eventData.eventOptions,
  }

  // Re-use the same per-server publish path so the event picks up session info,
  // identity, sdk metadata, etc. Awaited so callers know the event was processed.
  if (scope?.pending && !scope.pending.settled) {
    if (holdCustomEvent(scope.pending, event, trackingData.logger)) {
      return
    }
    event.sessionId = scope.pending.overflow.sessionId
    event.sessionSource = scope.pending.overflow.source
  }
  const attribution =
    scope?.attribution ??
    (unattributed ? withoutCaller(getSessionInfo(lowLevelServer, trackingData, event.sessionId)) : undefined)
  await captureEvent(lowLevelServer, event, trackingData.logger, attribution)
  trackingData.logger(`Captured event "${eventData.event}" for session ${event.sessionId}`)
}

export { deriveSessionIdFromMCPSession, newSessionId }
// Session tokens for stateless / multi-pod servers. Minted and decoded
// automatically on JSON-mode StreamableHTTP; SSE servers set the header
// themselves with `encodeSessionId`.
export {
  MCP_SESSION_HEADER,
  decodeSessionId,
  encodeSessionId,
  type SessionTokenPayload,
} from './extensions/session-token'
export { withMcpSessionHeader } from './extensions/session-header'
export {
  POSTHOG_MCP_ANALYTICS_SOURCE,
  PostHogMCPAnalyticsEvent,
  PostHogMCPAnalyticsProperty,
} from './extensions/constants'
// Host callbacks receive the SDK's `extra`/`ctx` unchanged, and the two SDK
// majors carry HTTP headers in different places and shapes. This reads either.
export { getRequestHeaders } from './extensions/request-headers'
export { getToolInputProperties } from './extensions/tool-input'
export { PostHogMCP, type PostHogMCPOptions } from './extensions/posthog-mcp'
export { getMoreToolsResult } from './extensions/tools'
export { sendFeedbackResult, SEND_FEEDBACK_TOOL_NAME } from './extensions/feedback'
export { setLogger } from './extensions/logger'
// Re-export the posthog-node client so a single import works:
//   import { PostHog, instrument } from "@posthog/mcp"
// posthog-node stays a peer dependency, so this resolves the host app's installed copy.
export { PostHog, type PostHogOptions } from 'posthog-node'
export type {
  FeedbackCaptureData,
  FeedbackExtraPropertySchema,
  CollectFeedbackOptions,
  FeedbackReport,
  FeedbackSentiment,
  FeedbackType,
  BeforeSendFn,
  CaptureEventData,
  CollectFeedbackConfig,
  InitializeCaptureData,
  InputAliasMap,
  InputRequiredCaptureData,
  McpAnalytics,
  McpCaptureCommon,
  MCPAnalyticsContextOptions,
  MCPAnalyticsIntentSource,
  MCPAnalyticsModelOptions,
  MCPAnalyticsModelSource,
  MCPAnalyticsOptions,
  MissingCapabilityCaptureData,
  PreparedToolCall,
  PreparedToolResult,
  PrepareToolCallOptions,
  PrepareToolListOptions,
  RequestHeaderBag,
  ShouldRecordInputKeyFn,
  ToolCallCaptureData,
  ToolErrorClassification,
  ToolErrorContext,
  ToolInputOptions,
  ToolsListCaptureData,
  UnknownToolCaptureData,
  UserIdentity,
} from './types'
export type IdentifyFunction = MCPAnalyticsOptions['identify']
export type { FetchHandler } from './extensions/fetch-handler'
export { instrument, instrumentFastMCP, instrumentFetchHandler, instrumentMutator }
