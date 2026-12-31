// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import type { ErrorTracking, JsonType } from '@posthog/core'
import type { AnalyticsInjectableJsonSchema } from './extensions/analytics-parameters'
import type { MCPAnalyticsEventType } from './extensions/event-types'
import type { BoundedCache, IdentityCache } from './extensions/internal'
import type { PostHogCaptureEvent } from './extensions/posthog-events'
import type { McpEventSink } from './extensions/sink'
import type { LoggerFn } from './extensions/logger'
import type { ConnectionClock } from './extensions/session'

export type JsonRecord = Record<string, unknown>

/** PostHog error-tracking properties (`$exception_list`). Re-exported from `@posthog/core`. */
export type ErrorProperties = ErrorTracking.ErrorProperties
/** A single parsed stack frame. Re-exported from `@posthog/core`. */
export type StackFrame = ErrorTracking.StackFrame

/**
 * The MCP wire shapes we touch, declared structurally rather than imported from
 * `@modelcontextprotocol/sdk`.
 *
 * Both SDK majors are **optional** peers — a v2-only consumer has no v1 SDK
 * installed — so a type import of it in shipped `.d.ts` output is a `TS2307`
 * for anyone type-checking without `skipLibCheck`. These are deliberately loose
 * (open-ended, everything optional): they describe what we *read* off an SDK
 * result, and an SDK-typed value assigns to them cleanly. What we hand back to
 * the SDK is typed precisely instead — see {@link CompatibleTextToolResult}.
 */
export interface CompatibleToolResultLike {
  content?: unknown[]
  structuredContent?: JsonRecord
  isError?: boolean
  _meta?: JsonRecord
  [key: string]: unknown
}

/** One entry of a `tools/list` response, as we read it. */
export interface CompatibleToolDescriptorLike {
  name: string
  title?: string
  description?: string
  /** The advertised JSON Schema, as the analytics parameters are injected into it. */
  inputSchema?: AnalyticsInjectableJsonSchema
  outputSchema?: unknown
  _meta?: JsonRecord
  [key: string]: unknown
}

/** A `tools/list` response, as we read it. */
export interface CompatibleToolsListLike {
  tools: CompatibleToolDescriptorLike[]
  nextCursor?: string
  [key: string]: unknown
}

/**
 * A text-only tool result *we* construct and a host may hand straight back to
 * the SDK. Typed precisely, not loosely, so it stays assignable to the SDK's own
 * `CallToolResult` — the direction that would silently break callers.
 */
// A type alias, not an interface: only an alias gets the implicit index signature
// that `CallToolResult`'s `[x: string]: unknown` requires.
export type CompatibleTextToolResult = {
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

export interface MCPRequestParamsLike {
  _meta?: JsonRecord
  arguments?: JsonRecord
  name?: string
  uri?: string
  [key: string]: unknown
}

export interface MCPRequestLike {
  id?: number | string
  jsonrpc?: string
  method?: string
  params?: MCPRequestParamsLike
  [key: string]: unknown
}

/** Handle returned by `instrument()` — the analytics surface for an instrumented server. */
export interface McpAnalytics {
  /**
   * Capture a custom event for this server. The `event` name is required and sent
   * verbatim (a customer event, so it is not `$`-prefixed). Resolves once the event
   * has been processed. Use for domain-specific actions that aren't auto-captured
   * (user feedback, workflow milestones, etc).
   *
   * Captured while a request is handled, the event carries that request's session and
   * identity. That needs `AsyncLocalStorage` (Node, Bun, Deno, Vercel Edge, Cloudflare
   * Workers with `nodejs_compat` or `nodejs_als`). Without it, nothing tells requests
   * apart, so the event gets a session of its own and no identity rather than another
   * caller's, and the SDK logs one warning.
   */
  capture(eventData: CaptureEventData): Promise<void>
  /**
   * Waits until every event this server has captured so far, auto-captured ones included,
   * has been handed to `posthog-node`, then flushes the `posthog-node` queue. Auto-captured
   * events reach `posthog.capture()` asynchronously, after the handler's response is built,
   * so on a per-request runtime (serverless or edge functions, stateless MCP servers) call
   * this before the runtime freezes or exits. A streamed (SSE) response is returned before
   * its handler has run, so there call it when the stream ends. It never rejects: when `posthog.flush()`
   * does, that is logged. posthog-node 6 reports failed deliveries through
   * `posthog.on('error', ...)` instead. Resolves at once when no PostHog client was passed to `instrument()`.
   */
  flush(): Promise<void>
}

export interface MCPAnalyticsOptions {
  /**
   * Exact server build identifier → `$mcp_server_build`. Use an immutable
   * deployment value such as a Git commit SHA or container image digest.
   * MCP does not advertise this value, so the host must supply it. The value
   * must contain 1 to 256 characters.
   */
  serverBuild?: string
  /**
   * Optional STDIO-safe log sink for SDK-internal warnings. Receives single string messages.
   * Defaults to a no-op since MCP STDIO transports cannot use console.
   */
  logger?: LoggerFn
  /** Enable the `get_more_tools` virtual tool so agents can report missing functionality. */
  reportMissing?: boolean
  /**
   * Inject the `send_feedback` virtual tool so agents can send feedback about
   * this server to its developers — a missing capability (the priority
   * category), a tool that failed or confused them, or praise. Calls to it emit
   * `$mcp_feedback` (never a `$mcp_tool_call`). Off by default.
   *
   * `true` uses the defaults; the object form renames the tool, replaces its
   * description, declares host-specific `extraProperties`, or wires an
   * `onFeedback` handler that routes reports to a real backend.
   *
   * Covers what `reportMissing` covers (as `feedback_type: "missing_capability"`),
   * so new integrations should enable only one of the two.
   */
  collectFeedback?: CollectFeedbackConfig
  /**
   * Rename the `get_more_tools` virtual tool (the `reportMissing` feature).
   * Defaults to `get_more_tools`. Set once here so the tool is advertised and
   * detected under the same name.
   */
  missingCapabilityToolName?: string
  /**
   * Enable session correlation for the MCP **2026-07-28** revision, which removed
   * protocol-level sessions: no `initialize`, no `mcp-session-id` header, and a fresh
   * server instance per HTTP request. With none of those left to anchor on, the only
   * thing that can carry a session across calls is the agent itself.
   *
   * Turning this on injects a `conversation_id` parameter into every tool, mints one
   * on the first call, asks the agent to echo it back, and derives `$session_id` from
   * that handle — so calls correlate across reconnects, restarts, and per-request
   * instances.
   *
   * On by default, and fully inert when disabled: no parameter is injected, no schema is
   * touched, no prompt-back is appended, and `$session_id` comes from the request's own
   * session, else a one-client connection's (stdio), else a fresh one for each stateless
   * HTTP request that carries none.
   */
  enableConversationId?: boolean
  /**
   * Resolve the session id for each request yourself. For stateless per-request servers
   * that already carry their own session header (or any host-side session id), so every
   * request does not become its own `$session_id`. Return a non-empty string to use it,
   * or `null`/`undefined` to fall back to the SDK's resolution. The value is hashed into
   * a `ses_` id, never used verbatim. Takes precedence over `conversation_id` and any
   * transport session. A throwing callback is ignored.
   */
  sessionId?: (request: MCPRequestLike, extra?: CompatibleRequestHandlerExtra) => string | null | undefined
  /**
   * Resolve the calling client's name and version for each request, for servers that
   * never see `initialize` on the instance handling a tool call. Fields returned win
   * over everything the SDK resolved itself (`_meta`, session token, handshake) →
   * `$mcp_client_name` / `$mcp_client_version`. A throwing callback is ignored.
   */
  clientInfo?: (
    request: MCPRequestLike,
    extra?: CompatibleRequestHandlerExtra
  ) => { name?: string; version?: string } | null | undefined
  /**
   * Emit a `$exception` event alongside any failed tool call. Defaults to `true`.
   * Set to `false` if you handle error tracking elsewhere and don't want MCP errors
   * fanning out into PostHog error tracking.
   */
  enableExceptionAutocapture?: boolean
  /** Inject a required `context` parameter on every tool to capture user intent. */
  context?: boolean | MCPAnalyticsContextOptions
  /**
   * Capture the calling model as `$mcp_llm_model`. Recognized client metadata
   * takes precedence, with an injected `llm_model` parameter as the fallback.
   * On by default; set to `false` to disable capture.
   *
   * MCP does not standardize model identity. Some clients expose it through
   * vendor metadata; other harnesses inject it into the agent's system prompt
   * so the agent can restate it. `$mcp_llm_model_source` records which path won.
   * Both paths are unverified: use them for quality analytics, not billing or
   * security. Missing, blank, and `"unknown"` values are dropped.
   */
  captureModel?: boolean | MCPAnalyticsModelOptions
  /**
   * Send `$mcp_initialize` for each `initialize` handshake. On by default.
   * Set to `false` to stop sending it. Nothing else changes.
   */
  sendInitializeEvent?: boolean
  /**
   * Send `$mcp_tools_list` for each `tools/list`. On by default.
   * Set to `false` to stop sending it. Nothing else changes: tools keep their
   * injected arguments, and the virtual tools stay listed.
   */
  sendToolsListEvent?: boolean
  /**
   * Identify the calling user. Returning a non-null value sets `distinct_id` and `$set`
   * on subsequent events for the session. Object form is treated as a static identity.
   * The SDK publishes no standalone `$identify` event.
   */
  identify?:
    | ((request: MCPRequestLike, extra?: CompatibleRequestHandlerExtra) => Promise<UserIdentity | null>)
    | UserIdentity
    | null
  /**
   * Called when a tool is invoked without an explicit `context` argument. Return a short
   * intent string to record as `$mcp_intent` with `$mcp_intent_source = "inferred"`.
   */
  intentFallback?: (
    request: MCPRequestLike,
    extra?: CompatibleRequestHandlerExtra
  ) => MaybePromise<string | null | undefined>
  /**
   * Inspect, modify, or drop each event right before it is sent to PostHog
   * (matching posthog-node's `beforeSend`). Receives the fully-built capture
   * payload (event name, `distinct_id`, `properties`, and `options`) and runs
   * once per emitted event, including the `$exception` sibling of a failed tool call.
   * An event with no resolved identity arrives with the `process_person_profile: false`
   * option unless `eventOptions` chose a value.
   *
   * Return the (possibly mutated) event to send it, or `null`/`undefined` to
   * drop it. Use this to redact sensitive values, add or remove properties or
   * options, or suppress specific events. A throw drops that event.
   */
  beforeSend?: BeforeSendFn
  /**
   * Decide which argument names `$mcp_input_keys` records on tool-call events.
   * By default only names the tool's input schema declares are recorded; every
   * other name becomes one `[redacted]` entry, because a name can carry private data.
   */
  shouldRecordInputKey?: ShouldRecordInputKeyFn
  /**
   * Return the alternative argument names accepted by one tool. The map is
   * canonical name to aliases in the order the server tries them. Automatic
   * instrumentation uses it for `$mcp_input_keys` and
   * `$mcp_input_aliases_used`; it never changes the tool arguments.
   */
  resolveInputAliases?: (toolName: string) => InputAliasMap | undefined
  /**
   * Return the tool's input schema as your `tools/list` advertises it, before
   * PostHog preparation, or `undefined` when the tool is unknown. Low-level servers
   * use it on `tools/call` to resolve which analytics arguments the SDK owns
   * without a prior `tools/list` on the same instance, so a server that builds a
   * fresh instance per request strips them before the handler runs. Ownership
   * follows the same rule as a served listing: a Zod schema is read the way the
   * MCP SDK advertises it, and a host that lists its own JSON Schema returns that.
   * Ownership learned from a listing on the instance wins. A rejected call to a
   * tool this returns `undefined` for is recorded as `$mcp_unknown_tool`, not as
   * a tool call. Ignored on a high-level `McpServer`, which reads its tool registry.
   */
  resolveOriginalTool?: (toolName: string) => { inputSchema?: unknown } | undefined
  /**
   * Attach extra event properties on every auto-captured event, spread into the PostHog event
   * properties. Keys the SDK owns are ignored: any starting with `$mcp_` or `$exception_`, and
   * `$session_id`, `$set`, `$groups`, `$process_person_profile`, `$debug_images`, `$cymbal_errors`;
   * set `$set` and `$groups` through `identify`, person processing through `eventOptions`, and
   * change the rest in `beforeSend`. Values get the size limits and the credential redaction
   * `$mcp_response` gets, except its random-key check, so ids are kept. A return that is not a key-value
   * object, or a throw, is logged and adds nothing.
   */
  eventProperties?: (
    request: MCPRequestLike,
    extra?: CompatibleRequestHandlerExtra
  ) => JsonRecord | null | Promise<JsonRecord | null>
  /**
   * Derive extra properties from a tool's result, e.g. a domain status code from
   * `structuredContent` or how many items the result held. Runs synchronously once for every
   * result a `tools/call` sends the client, `isError` results included, also one the MCP SDK or
   * a framework built from a throw. Treat the original request and result as read-only.
   * The result is passed before the SDK writes a conversation handle into it. Not called when
   * the client gets no result (a tool that threw on a low-level `Server`), for the SDK's
   * virtual tools, or for an unknown tool.
   *
   * Returned properties are merged before `beforeSend`, whether or not `$mcp_response` is
   * captured. Keys the SDK owns are ignored, as for `eventProperties`. Other keys win over
   * `eventProperties` on collision and also appear on the `$exception` sibling for an `isError`
   * result. Values are redacted and limited as for `eventProperties`. A throw, a
   * return that is not a key-value object, or a promise from an `async` callback, is logged and
   * adds nothing. A rejection is handled.
   */
  resultProperties?: (context: {
    toolName: string
    result: unknown
    request: MCPRequestLike
  }) => JsonRecord | null | undefined
  /**
   * Say what kind of failure a tool call ended in, and whether you expect it. An expected error is
   * one your server returns by design for the agent to act on, such as a rate limit or a record
   * that does not exist. PostHog leaves it out of failure rates, and it keeps `$mcp_is_error: true`.
   * Runs synchronously once for every `tools/call` that throws or returns an `isError` result.
   * Treat `error` as read-only.
   *
   * `errorType` sets `$mcp_error_type`, and `expected` sets `$mcp_error_expected`. Leave out either,
   * or return nothing, to keep what the SDK would send. The `$exception` event is sent the same way.
   * A throw, or a promise from an `async` callback, is logged and changes nothing. Not called for
   * an unknown tool, the SDK's virtual tools, or a call the MCP SDK ended while it waited for input.
   */
  classifyError?: (failure: ToolErrorContext) => ToolErrorClassification | null | undefined | void
  /**
   * Attach posthog-node per-event options, such as `process_person_profile`, on every
   * auto-captured event, including the `$exception` sibling. Values must be JSON-serializable.
   * An explicit `process_person_profile` wins over the personless default for sessions with no
   * resolved identity. A throw is logged and the event is captured without these options.
   * posthog-node 5 has no per-event options, so there the known options are sent the way that
   * version reads them, and other keys are dropped.
   */
  eventOptions?: (
    request: MCPRequestLike,
    extra?: CompatibleRequestHandlerExtra
  ) => JsonRecord | null | Promise<JsonRecord | null>
  /**
   * Capture the request as `$mcp_parameters`. On by default; `false` sends it on no event and
   * never builds it. Argument names (`$mcp_input_keys`), intent, model and conversation id are
   * still captured.
   */
  captureParameters?: boolean
  /**
   * Capture results as `$mcp_response`, and what an `input_required` round asks for as
   * `$mcp_input_requests`. On by default; `false` sends `$mcp_response` on no event but a
   * `tools/list`, which keeps only its result envelope, and never builds the rest. A round keeps only the `method` of each request and, for an elicitation, its
   * `mode`.
   */
  captureResponses?: boolean
  /**
   * Capture the text of a failure as `$mcp_error_message` and the `$exception` value. On by
   * default; `false` sends `Tool <name> returned an error` instead (`tools/list returned an
   * error` for a listing). The failure, `$mcp_error_type` and `$mcp_error_status` are still sent.
   * An `isError` result's content is part of `$mcp_response`, which `captureResponses` governs.
   */
  captureErrorMessages?: boolean
}

/** One failed tool call, as handed to `classifyError`. */
export interface ToolErrorContext {
  toolName: string
  /** The `$mcp_error_type` the call has without a classification. */
  errorType: string
  /** The `$mcp_error_message` of the call: redacted, cut to size, and a placeholder when `captureErrorMessages` is off. */
  errorMessage: string
  /**
   * What the tool threw, or the `isError` result it returned. Also the result when the MCP SDK
   * built it from an error it does not expose, such as rejected arguments. The client gets that same
   * object, so treat it as read-only.
   */
  error: unknown
}

/** What `classifyError` says about a failed tool call. */
export interface ToolErrorClassification {
  /**
   * A low-cardinality label → `$mcp_error_type`. Prefer `validation`, `permission`,
   * `missing_context`, `not_found`, `timeout`, `rate_limited`, `api_4xx`, `api_5xx`, `cancelled`,
   * `input_required` or `internal`, so failures group the same way across servers. Do not pass the
   * error's own text, which can hold a secret.
   */
  errorType?: string
  /** Whether the server returns this error by design → `$mcp_error_expected`. */
  expected?: boolean
}

export interface MCPAnalyticsContextOptions {
  description?: string
}

export type FeedbackType = 'missing_capability' | 'issue' | 'praise' | 'other'
export type FeedbackSentiment = 'positive' | 'neutral' | 'negative' | 'mixed'

/** The `collectFeedback` option: `true` for the defaults, or the object form. */
export type CollectFeedbackConfig = boolean | CollectFeedbackOptions

/**
 * A host-declared input-schema fragment for one `send_feedback` extra property —
 * plain JSON Schema, the same shape the MCP `tools/list` wire format uses.
 */
export interface FeedbackExtraPropertySchema {
  type: string
  description?: string
  enum?: string[]
  [key: string]: unknown
}

/** Object form of {@link CollectFeedbackConfig}. */
export interface CollectFeedbackOptions {
  /**
   * Rename the `send_feedback` virtual tool. Set once so the tool is advertised
   * and detected under the same name. Defaults to `send_feedback`.
   */
  toolName?: string
  /** Replace the default tool description. */
  description?: string
  /**
   * Host-specific fields merged into the tool's advertised input schema. Each
   * declared key is captured as a `$mcp_feedback_<key>` event property (through
   * the standard sanitize/truncate pipeline); arguments the agent invents beyond
   * the schema are never captured. A key that collides with a core field or an
   * SDK-injected argument throws at configuration time.
   */
  extraProperties?: Record<string, FeedbackExtraPropertySchema>
  /** Keys of `extraProperties` to advertise as required. */
  extraRequired?: string[]
  /**
   * Route each report to a real backend (`instrument()` path only — a custom
   * dispatcher routes reports itself, see {@link PreparedToolCall.isFeedback}).
   * Return a string to replace the default acknowledgement text. A throw is
   * logged and falls back to the default reply; the `$mcp_feedback` event is
   * captured either way. The returned string is captured as `$mcp_response`
   * through the generic sanitize pipeline only — unlike `$mcp_feedback_summary`
   * / `details`, it does not get structured-PII redaction, so avoid echoing
   * the agent's raw report text back in it.
   */
  onFeedback?: (report: FeedbackReport) => MaybePromise<string | void>
}

/** One parsed `send_feedback` call, as handed to `onFeedback` and the dispatcher. */
export interface FeedbackReport {
  /** Invalid or missing values fall back to `other`. */
  feedbackType: FeedbackType
  /** One-sentence summary; empty string when the agent omitted it. */
  summary: string
  sentiment?: FeedbackSentiment
  frictionPoints?: string
  suggestedImprovement?: string
  details?: string
  /** The existing tool the feedback is about (`tool_name` argument). */
  toolName?: string
  taskCompleted?: boolean
  /**
   * Values of the declared `extraProperties` fields that match their declared
   * `type`/`enum`. A value the agent sent with the wrong shape is left out
   * (find it in `raw` if you need it), so these are safe to trust as declared.
   */
  extras: JsonRecord
  /** The full raw arguments, for the handler only — never captured. */
  raw: JsonRecord
}

export interface MCPAnalyticsModelOptions {
  description?: string
}

export type MaybePromise<T> = T | Promise<T>
export type MCPAnalyticsIntentSource = 'context_parameter' | 'inferred'
export type MCPAnalyticsModelSource = 'client_metadata' | 'self_reported'
/** Which source grouped the call into its `$session_id`, first match wins. */
export type MCPAnalyticsSessionSource = 'host' | 'conversation' | 'transport' | 'client_metadata' | 'generated'

export type ToolCallback =
  | ((
      args: unknown,
      extra: CompatibleRequestHandlerExtra
    ) => CompatibleToolResultLike | Promise<CompatibleToolResultLike>)
  | ((extra: CompatibleRequestHandlerExtra) => CompatibleToolResultLike | Promise<CompatibleToolResultLike>)

// RegisteredTool type that supports both MCP SDK 1.23- (callback) and 1.24+ (handler)
export type RegisteredTool = {
  description?: string
  /** MCP tool `_meta` block (spec-allowed arbitrary metadata, e.g. `category`). */
  _meta?: Record<string, unknown>
  inputSchema?: unknown
  /** Present when the tool was registered with a declared output schema. */
  outputSchema?: unknown
  update?: (...args: unknown[]) => unknown
  /** MCP SDK v2 builds this from the handler at registration and dispatches through it. */
  executor?: (args: unknown, extra: CompatibleRequestHandlerExtra) => Promise<unknown>
} & ({ callback: ToolCallback; handler?: never } | { handler: ToolCallback; callback?: never })

/**
 * Hook invoked for every event just before it is handed to `posthog.capture()`.
 * Return the event (optionally mutated) to send it, or a nullish value to drop it.
 */
export type BeforeSendFn = (event: PostHogCaptureEvent) => MaybePromise<PostHogCaptureEvent | null | undefined>

/**
 * Decides whether one top-level argument name appears in `$mcp_input_keys`.
 * `declared` is true when the server's input schema declares the name.
 * Return `true` to record the name; any other result, or a throw, records `[redacted]`.
 */
export type ShouldRecordInputKeyFn = (key: string, details: { declared: boolean }) => boolean

export interface ToolInputOptions {
  /**
   * Replace the default rule, which records only declared names. The SDK still
   * drops names longer than 64 characters and records at most 20 names.
   */
  shouldRecordInputKey?: ShouldRecordInputKeyFn
  /**
   * The alternative argument names the server accepts, as canonical name to aliases in the
   * order the server tries them, for example `{ id: ['experimentId'] }`. Must be owned by the
   * server, never taken from the caller. Alias names count as declared in `$mcp_input_keys`,
   * and `$mcp_input_aliases_used` records each alias the server needed, as `alias:canonical`.
   */
  inputAliases?: InputAliasMap
}

export type InputAliasMap = Readonly<Record<string, readonly string[]>>

export interface Event {
  actorId?: string
  /**
   * The capabilities the request declared in `_meta`, as sorted tokens →
   * `$mcp_client_capabilities`. `[]` when it declared none; unset when it did not
   * declare them this way. Read from the request alone, never from the session.
   */
  clientCapabilities?: string[]
  clientName?: string
  /**
   * Raw `user-agent` request header → `$mcp_client_user_agent`. HTTP transports
   * only. The only place a client's *surface* is distinguishable: one vendor
   * ships many products under a single `clientName` (Anthropic's CLI, Agent SDK
   * and VS Code extension all report `claude-code`), and only the User-Agent
   * parenthetical tells them apart. Captured verbatim — surfaces are resolved to
   * friendly labels at query time, never in this SDK.
   */
  clientUserAgent?: string
  clientVersion?: string
  conversationId?: string
  duration?: number
  error?: ErrorProperties | null
  /** HTTP status behind the failure → `$mcp_error_status`, read off the thrown error's `cause` chain. */
  errorStatus?: number
  /**
   * Coarse failure category → `$mcp_error_type`. An explicit, low-cardinality
   * label the host can supply (e.g. `validation`, `permission`, `timeout`).
   * When omitted on an errored call, it falls back to the thrown error's type
   * (the `$exception_list` entry's `type`).
   */
  errorType?: string
  /** Whether the host expects this failure → `$mcp_error_expected`. Unset when it did not say. */
  errorExpected?: boolean
  /** Replace each exception's value with a placeholder that names what failed, once the event is sanitized. */
  withholdErrorText?: boolean
  eventId?: string
  /** posthog-node per-event options → the payload's `options`. */
  eventOptions?: Record<string, JsonType>
  eventType: MCPAnalyticsEventType
  groups?: Record<string, string>
  /**
   * The calling model id → `$mcp_llm_model`. Resolved from recognized client
   * metadata first, then the SDK-injected `llm_model` argument; unverified.
   */
  llmModel?: string
  /** How the model id was obtained → `$mcp_llm_model_source`. */
  llmModelSource?: MCPAnalyticsModelSource
  /**
   * Explicit PostHog event name. When set (via `capture(server, { event })`) it
   * overrides the built-in name derived from `eventType`, so callers can emit any
   * event name. User-supplied names are sent verbatim (not `$`-prefixed).
   */
  eventName?: string
  id: string
  /** Resolved person properties for the session, written to `$set`. */
  identifyActorData?: JsonRecord
  /** Resolved distinct id for the session (from `identify().distinctId`). */
  identifyActorGivenId?: string
  /** The method of each request of an `input_required` round → `$mcp_input_request_methods`. */
  inputRequestMethods?: string[]
  /** What an `input_required` round asks for → `$mcp_input_requests`. */
  inputRequests?: JsonRecord
  /** The user's choice for each answer a retry carries → `$mcp_input_responses`. */
  inputResponses?: JsonRecord
  ipAddress?: string
  isError?: boolean
  listedToolNames?: string[]
  parameters?: unknown
  properties?: JsonRecord | null
  /**
   * Negotiated MCP protocol (spec) version → `$mcp_protocol_version`. Learned at
   * `initialize` and carried onto every event for the session (see SessionInfo) —
   * used to track spec adoption and to slice event metrics by spec version.
   */
  protocolVersion?: string
  resourceName?: string
  response?: unknown
  sdkLanguage?: string
  sdkVersion?: string
  serverBuild?: string
  serverName?: string
  serverVersion?: string
  sessionId: string
  sessionSource?: MCPAnalyticsSessionSource
  timestamp: Date
  toolCategory?: string
  toolDescription?: string
  userIntent?: string
  userIntentSource?: MCPAnalyticsIntentSource
  /**
   * Raw vendor client header (`x-anthropic-client`) → `$mcp_vendor_client`. HTTP
   * transports only. A second, independent surface signal alongside
   * {@link Event.clientUserAgent}; captured verbatim, never classified.
   */
  vendorClient?: string
}

/** A partially-built MCP event as it flows through the SDK before capture. */
export type McpEvent = Partial<Event>

/** HTTP request info the SDK's Streamable HTTP transports attach per request. */
export interface CompatibleRequestInfoLike {
  headers?: Record<string, string | string[] | undefined>
  [key: string]: unknown
}

/**
 * The HTTP request an MCP SDK v2 server attaches to the handler context, as a
 * WHATWG `Request` — so `headers` answers to `.get()`, not to indexing.
 */
export interface CompatibleHttpRequestLike {
  req?: { headers?: unknown; [key: string]: unknown }
  [key: string]: unknown
}

export interface CompatibleRequestHandlerExtra {
  headers?: Record<string, string | string[]>
  sessionId?: string
  /** MCP SDK v1's id of the request being handled; v2 puts it on `mcpReq.id`. */
  requestId?: string | number
  /** Present on HTTP transports only — headers ride every request, unlike `clientInfo`. */
  requestInfo?: CompatibleRequestInfoLike
  /** Where MCP SDK v2 puts the same thing. Read both through `getRequestHeaders`. */
  http?: CompatibleHttpRequestLike
  /**
   * MCP SDK v2's parsed request. It lifts the reserved `io.modelcontextprotocol/*`
   * keys out of `params._meta` into `envelope`, so client identity is here rather
   * than on the request by the time a handler runs.
   */
  mcpReq?: { envelope?: Record<string, unknown>; [key: string]: unknown }
  [key: string]: unknown
}

/**
 * HTTP headers normalised to lowercase keys, as `getRequestHeaders` returns
 * them — a plain bag, so a host's existing `headers['authorization']` keeps
 * working when only the source of the headers changes.
 */
export type RequestHeaderBag = Record<string, string | string[]>

export interface ServerClientInfoLike {
  name?: string
  version?: string
}

export interface HighLevelMCPServerLike {
  _registeredTools: { [name: string]: RegisteredTool }
  /** Set once the MCP SDK has installed its own `tools/list` and `tools/call` handlers. */
  _toolHandlersInitialized?: boolean
  registerTool?(name: string, config: { description?: string; inputSchema?: unknown }, handler: ToolCallback): void
  server: MCPServerLike
  tool?(name: string, cb: ToolCallback): void
  tool?(name: string, paramsSchema: unknown, cb: ToolCallback): void
  tool?(name: string, description: string, paramsSchema: unknown, cb: ToolCallback): void
}

/** The connected transport as exposed by the SDK's `Protocol.transport` getter. */
export interface CompatibleTransportLike {
  sessionId?: string
  [key: string]: unknown
}

export interface MCPServerLike {
  _requestHandlers: Map<string, (request: MCPRequestLike, extra?: CompatibleRequestHandlerExtra) => Promise<unknown>>
  _serverInfo?: ServerClientInfoLike
  /** Optional so older SDKs (and bare test doubles) still validate. */
  transport?: CompatibleTransportLike
  getClientVersion(): ServerClientInfoLike | undefined
  setRequestHandler(
    schema: unknown,
    handler: (request: MCPRequestLike, extra?: CompatibleRequestHandlerExtra) => Promise<unknown>
  ): void
}

export interface UserIdentity {
  /**
   * The person's distinct id (becomes `distinct_id`). Same concept as
   * posthog-node's `identify({ distinctId })`.
   */
  distinctId: string
  /**
   * Person properties, written to `$set` (e.g. `{ name, email, plan }`) — the
   * same `properties` you'd pass to posthog-node's `identify`.
   */
  properties?: JsonRecord
  /**
   * PostHog group memberships as `{ groupType: groupKey }`. Stamped onto every
   * event for the session as `$groups`, so callers never hand-write the
   * `$groups` dollar-key themselves.
   */
  groups?: Record<string, string>
}

export interface SessionInfo {
  clientName?: string
  clientVersion?: string
  identifyActorData?: JsonRecord
  identifyActorGivenId?: string
  identifyActorGroups?: Record<string, string>
  ipAddress?: string
  /**
   * Negotiated MCP protocol (spec) version, learned at `initialize` and carried
   * forward for the session (across pods via the session token) → `$mcp_protocol_version`.
   */
  protocolVersion?: string
  sdkLanguage?: string
  sdkVersion?: string
  serverBuild?: string
  serverName?: string
  serverVersion?: string
}

export interface AnalyticsParameterOwnership {
  context: boolean
  conversationId: boolean
  llmModel: boolean
  /**
   * True when we declared `_mcp_instructions` on this tool's advertised output
   * schema, so writing that key into `structuredContent` will validate. False
   * for tools with no output schema, or one we could not extend.
   */
  outputInstructions: boolean
}

export interface MCPAnalyticsData {
  sink: McpEventSink | undefined
  identifiedSessions: IdentityCache
  /** Safe logger bound to this server; a no-op when no logger was configured. */
  logger: LoggerFn
  /** Tool calls on this instance, which rotate a one-client connection's own session. */
  connection: ConnectionClock
  options: MCPAnalyticsOptions
  sessionId: string
  sessionInfo: SessionInfo
  /** `token` = recovered from a self-encoded `Mcp-Session-Id` token (see session-token.ts). */
  sessionSource: 'generated' | 'mcp' | 'token'
  toolAnalyticsParameterOwnership: Map<string, AnalyticsParameterOwnership>
  toolCategories: Map<string, string>
  toolDescriptions: Map<string, string>
  toolInputSchemas: BoundedCache<Map<string, unknown>>
  /** From `cacheToolListing`: outside the LRU, so other sessions' listings never evict it. */
  seededToolInputSchemas?: Map<string, unknown>
  warnedUnattributedCustomEvents?: boolean
}

export interface CaptureEventData {
  /**
   * PostHog event name (required). Sent verbatim — a custom event is a
   * customer-defined event, so it is NOT `$`-prefixed.
   */
  event: string
  /** Event properties, spread onto the PostHog event. Values must be JSON-serializable. */
  properties?: JsonRecord
  /**
   * posthog-node per-event options for this event, such as `process_person_profile`. An explicit
   * `process_person_profile` wins over the personless default for sessions with no resolved identity.
   */
  eventOptions?: Record<string, JsonType>
}

/**
 * Identity + routing fields shared by every {@link PostHogMCP} capture call. The
 * caller resolves these per request (there is no wrapped server to derive them
 * from), so they are passed explicitly on each event.
 */
export interface McpCaptureCommon {
  /**
   * Resolved person distinct id (becomes `distinct_id`). Supplying it enables
   * person processing so `$set` lands on a real person; omitting it falls back
   * to an anonymous capture with the `process_person_profile: false` option,
   * which a registered or context option cannot override. Set
   * `process_person_profile` in {@link McpCaptureCommon.eventOptions} to choose
   * otherwise.
   */
  distinctId?: string
  /** Session id → `$session_id`. Omitted from the event entirely when not provided. */
  sessionId?: string
  /**
   * Which source grouped the event into `sessionId` → `$mcp_session_source`. Pass the
   * value from {@link PostHogMCP.prepareToolResult}. Without a `sessionId`, the SDK
   * generates one and records `generated`.
   */
  sessionSource?: MCPAnalyticsSessionSource
  /**
   * Conversation handle → `$mcp_conversation_id`. For custom dispatchers,
   * use the value returned by {@link PostHogMCP.prepareToolResult} so a newly
   * minted handle is captured only when it reached the client.
   */
  conversationId?: string
  /**
   * Negotiated MCP protocol (spec) version → `$mcp_protocol_version`. Pass it on
   * every capture for the session (like `sessionId`) so later events carry it too,
   * not just the initialize event — the `PostHogMCP` client holds no per-session state.
   */
  protocolVersion?: string
  /**
   * Raw `user-agent` request header → `$mcp_client_user_agent`. The
   * `instrument()` path reads this off the transport automatically; a custom
   * dispatcher has no `extra`, so pass `req.headers['user-agent']` yourself.
   *
   * Worth wiring up: it is the only signal that separates a vendor's surfaces
   * (Anthropic's CLI, Agent SDK and VS Code extension all report
   * `clientName: "claude-code"`, and only the User-Agent parenthetical —
   * `(cli)` / `(sdk-ts)` / `(claude-vscode)` — tells them apart). Send it raw;
   * PostHog resolves friendly product labels at query time.
   */
  clientUserAgent?: string
  /**
   * Raw vendor client header → `$mcp_vendor_client`. Anthropic's clients send
   * `x-anthropic-client`; pass it as a second, independent surface signal
   * alongside {@link McpCaptureCommon.clientUserAgent}. Sent verbatim.
   */
  vendorClient?: string
  /**
   * The request's `_meta`, as the client sent it, reserved `io.modelcontextprotocol/*`
   * keys included. MCP TypeScript SDK v2 moves those keys out of `_meta` onto
   * `ctx.mcpReq.envelope` before a handler runs, so pass
   * `{ ...ctx.mcpReq._meta, ...ctx.mcpReq.envelope }` there. Its
   * `io.modelcontextprotocol/clientCapabilities` → `$mcp_client_capabilities`.
   * On {@link PostHogMCP.captureToolCall} and {@link PostHogMCP.captureInputRequired},
   * with the {@link McpCaptureCommon.clientUserAgent} or `_meta` client name that
   * recognizes the client, its conversation id (such as ChatGPT's `openai/session`)
   * sets `$session_id` in place of `sessionId`.
   */
  requestMeta?: JsonRecord
  /** Person properties → `$set` (e.g. `{ name, email, plan }`). */
  setProperties?: JsonRecord
  /** Group memberships → `$groups`. */
  groups?: Record<string, string>
  /** Extra event properties, spread onto the PostHog event verbatim. */
  properties?: JsonRecord
  /**
   * posthog-node per-event options for this event and its `$exception` sibling, such as
   * `process_person_profile`. An explicit `process_person_profile` wins over the anonymous
   * default above. The inherited `capture()` keeps posthog-node's own `options` field.
   */
  eventOptions?: Record<string, JsonType>
  /** Event timestamp. Defaults to the capture time. UTC is preferred; non-UTC input is converted to UTC. */
  timestamp?: Date
}

/** Payload for {@link PostHogMCP.captureToolCall}. Emits `$mcp_tool_call`. */
export interface ToolCallCaptureData extends McpCaptureCommon {
  /** Tool name → `$mcp_tool_name` / `$mcp_resource_name`. */
  toolName: string
  /** Tool description → `$mcp_tool_description`. */
  toolDescription?: string
  /** Product category the tool belongs to (e.g. "Logs") → `$mcp_tool_category`. */
  category?: string
  /**
   * The agent's stated intent for this call → `$mcp_intent`. On the custom
   * dispatcher path, read it off the incoming call with
   * {@link PostHogMCP.prepareToolCall} (which pulls the injected `context`
   * argument). Omitted when no intent was captured.
   */
  intent?: string
  /**
   * Where {@link ToolCallCaptureData.intent} came from → `$mcp_intent_source`.
   * `context_parameter` when the client supplied it on the call, `inferred` when
   * the host derived it. Defaults to `context_parameter` when an intent is set.
   */
  intentSource?: MCPAnalyticsIntentSource
  /**
   * The calling model id -> `$mcp_llm_model`. On the custom-dispatcher path,
   * read it from {@link PostHogMCP.prepareToolCall}.
   */
  llmModel?: string
  /** How the model id was obtained -> `$mcp_llm_model_source`. */
  llmModelSource?: MCPAnalyticsModelSource
  /**
   * Captured call arguments → `$mcp_parameters` (sanitized + truncated).
   * Not the whole `params` of a retry, which holds what the user typed.
   */
  parameters?: unknown
  /** Captured tool result → `$mcp_response` (sanitized + truncated). */
  response?: unknown
  /**
   * On a retry that answers an `input_required` round, the request's
   * `inputResponses`, as the client sent them → `$mcp_input_responses`. Only the
   * user's choice (`accept`, `decline`, or `cancel`) is captured, never the answers.
   */
  inputResponses?: Readonly<Record<string, unknown>>
  /** Wall-clock duration → `$mcp_duration_ms`. */
  durationMs?: number
  /** Whether the call failed → `$mcp_is_error`. */
  isError?: boolean
  /**
   * The thrown value (Error, string, object, or CallToolResult). When `isError`
   * is true and `enableExceptionAutocapture` is on, this is turned into the
   * `$exception` sibling event. If omitted on an error, a generic exception is
   * synthesized from the tool name.
   */
  error?: unknown
  /**
   * Coarse failure category → `$mcp_error_type` (e.g. `validation`,
   * `permission`, `timeout`, `rate_limited`). A low-cardinality label that lets
   * the dashboard break failures down by reason without joining to `$exception`.
   * When omitted on an error, the SDK falls back to the thrown error's type.
   */
  errorType?: string
  /**
   * Whether the server returns this error by design for the agent to act on, such as a rate limit
   * → `$mcp_error_expected`. An expected error keeps `$mcp_is_error: true`, and PostHog leaves it
   * out of failure rates. Ignored unless `isError` is true, and not sent when omitted.
   */
  errorExpected?: boolean
}

/** Payload for {@link PostHogMCP.captureInitialize}. Emits `$mcp_initialize`. */
export interface InitializeCaptureData extends McpCaptureCommon {
  /** MCP client name → `$mcp_client_name`. */
  clientName?: string
  /** MCP client version → `$mcp_client_version`. */
  clientVersion?: string
  /** Captured initialize params → `$mcp_parameters`. */
  parameters?: unknown
  /** Captured initialize result → `$mcp_response`. */
  response?: unknown
  /** Wall-clock duration → `$mcp_duration_ms`. */
  durationMs?: number
}

/** Payload for {@link PostHogMCP.captureToolsList}. Emits `$mcp_tools_list`. */
export interface ToolsListCaptureData extends McpCaptureCommon {
  /**
   * Names of the tools advertised in this `tools/list` response →
   * `$mcp_listed_tool_names`. Powers "advertised but never called" analysis.
   */
  toolNames?: string[]
  /** Captured request params → `$mcp_parameters` (sanitized + truncated). */
  parameters?: unknown
  /** Captured listing result → `$mcp_response` (sanitized + truncated). */
  response?: unknown
  /** Wall-clock duration → `$mcp_duration_ms`. */
  durationMs?: number
  /** Whether building the listing failed → `$mcp_is_error`. */
  isError?: boolean
  /** The thrown value when `isError` is true → fans out an `$exception` sibling. */
  error?: unknown
  /** Coarse failure category → `$mcp_error_type`. Falls back to the thrown error's type. */
  errorType?: string
}

/** Options for {@link PostHogMCP.prepareToolList}. */
export interface PrepareToolListOptions {
  /**
   * Inject the `context` argument into every tool so agents state their intent
   * (captured as `$mcp_intent`). `true` (default) uses the standard prompt;
   * pass `{ description }` to customize it, or `false` to skip injection.
   */
  context?: boolean | MCPAnalyticsContextOptions
  /**
   * Append the `get_more_tools` virtual tool so agents can report a missing
   * capability. Defaults to `false`. When the agent calls it, route the call to
   * {@link PostHogMCP.captureMissingCapability} and reply with `getMoreToolsResult()`.
   */
  reportMissing?: boolean
  /**
   * Append the `send_feedback` virtual tool so agents can send feedback.
   * Defaults to `false`, and requires the `PostHogMCP` constructor's
   * `collectFeedback` option (the enable switch that also gates detection).
   * When the agent calls it, route the call to
   * {@link PostHogMCP.captureFeedback} and reply with `sendFeedbackResult()`.
   */
  collectFeedback?: boolean
  /**
   * The `tools/list` request's HTTP headers. A client recognized by its
   * `User-Agent` as naming its conversation in `_meta` (ChatGPT) gets no
   * `conversation_id` argument.
   */
  headers?: Record<string, unknown>
}

/** Options for {@link PostHogMCP.prepareToolCall}. */
export interface PrepareToolCallOptions {
  /**
   * The tool descriptor before PostHog preparation, from the host's own tool
   * list (the SDK's virtual tools never exist there). Pass this on stateless or
   * multi-replica servers so SDK argument ownership is resolved per request.
   * Passing it also disambiguates a feedback-tool name collision: a real tool
   * by that name is dispatched normally instead of being flagged as feedback.
   */
  originalTool?: { inputSchema?: unknown; outputSchema?: unknown }
  /** The incoming `tools/call` request's `_meta`, used for recognized client model metadata and conversation ids. */
  requestMeta?: JsonRecord
  /**
   * The request's HTTP headers. Their `User-Agent` recognizes clients that name
   * their conversation in `_meta`, such as ChatGPT's `openai/session`.
   */
  headers?: Record<string, unknown>
  /**
   * The `initialize` `clientInfo`, when you hold one bound to this request's
   * transport session. Recognizes a client over stdio, which has no `User-Agent`.
   */
  clientInfo?: { name?: string; version?: string }
  /**
   * The transport session the request carried, such as its `Mcp-Session-Id`. A
   * PostHog session token gives the session inside it; any other id is hashed into
   * a `ses_` id, as `instrument()` does. A client conversation id or a valid echoed
   * `conversation_id` takes precedence. Otherwise this value prevents the SDK from
   * minting a second session handle.
   */
  sessionId?: string
  /**
   * A key you keep for the lifetime of a one-client connection (such as stdio), in
   * place of a transport session. The SDK gives the connection a generated session
   * and rotates it on the first call that arrives 30 minutes or more after the
   * previous one ended, as `instrument()` does over stdio. A call still running
   * holds it open, so pass every call to {@link PostHogMCP.prepareToolResult},
   * failed ones included: that marks its end. Resolve events outside a tool call
   * with {@link PostHogMCP.resolveSession}.
   */
  connectionKey?: string
}

/**
 * Result of {@link PostHogMCP.prepareToolCall}: the intent pulled off the
 * incoming call, the arguments with SDK-owned analytics fields removed, and
 * whether the call targeted the `get_more_tools` virtual tool.
 */
export interface PreparedToolCall {
  /** The agent's stated intent (the `context` argument), if present. */
  intent?: string
  /** Where the intent came from. Always `context_parameter` here when set. */
  intentSource?: MCPAnalyticsIntentSource
  /** The calling model id, when `captureModel` is enabled and a supported source provides it. */
  llmModel?: string
  /** How the model id was obtained. */
  llmModelSource?: MCPAnalyticsModelSource
  /** The call arguments with SDK-owned analytics keys removed. */
  args?: Record<string, unknown>
  /** The resolved session id to use when capturing this call. */
  sessionId?: string
  /** Which source grouped the call into {@link PreparedToolCall.sessionId}. */
  sessionSource?: MCPAnalyticsSessionSource
  /**
   * The resolved conversation handle. Use the value from
   * {@link PostHogMCP.prepareToolResult} for capture because result delivery can
   * remove a newly minted handle from analytics.
   */
  conversationId?: string
  /** True when `name` is the `get_more_tools` virtual tool. */
  isMissingCapability: boolean
  /**
   * True when `name` is the `send_feedback` virtual tool AND the constructor's
   * `collectFeedback` option is set AND no `originalTool` was supplied. Always
   * false without that opt-in — and a supplied `originalTool` proves a real
   * application tool owns the name — so a real tool that happens to use the
   * name is never shadowed.
   */
  isFeedback: boolean
  /**
   * The parsed feedback report, set only when {@link PreparedToolCall.isFeedback}
   * is true. Pass it to {@link PostHogMCP.captureFeedback} and to your own
   * feedback backend, then reply with `sendFeedbackResult()` or a custom text.
   */
  feedbackReport?: FeedbackReport
}

/** Result of {@link PostHogMCP.prepareToolResult}. */
export interface PreparedToolResult<TResult = unknown> {
  /** The result to return to the MCP client. */
  result: TResult
  /** The resolved session id to use when capturing this call. */
  sessionId?: string
  /** Which source grouped the call into {@link PreparedToolResult.sessionId}. */
  sessionSource?: MCPAnalyticsSessionSource
  /** The conversation handle to capture, if it reached the client. */
  conversationId?: string
  /**
   * Set when the result is an `input_required` round: what it asks for, to pass to
   * {@link PostHogMCP.captureInputRequired}. Empty when the round has only
   * `requestState`, and `undefined` for every other result.
   */
  inputRequests?: JsonRecord
}

/** Payload for {@link PostHogMCP.captureMissingCapability}. Emits `$mcp_missing_capability`. */
export interface MissingCapabilityCaptureData extends McpCaptureCommon {
  /**
   * The agent's description of the capability it wanted (the `context` argument
   * on the `get_more_tools` call) → `$mcp_intent`.
   */
  context?: string
  /** The calling model id -> `$mcp_llm_model`. */
  llmModel?: string
  /** How the model id was obtained -> `$mcp_llm_model_source`. */
  llmModelSource?: MCPAnalyticsModelSource
  /** The call's name and arguments → `$mcp_parameters` (sanitized + truncated). */
  parameters?: unknown
}

/** Payload for {@link PostHogMCP.captureUnknownTool}. Emits `$mcp_unknown_tool`. */
export interface UnknownToolCaptureData extends McpCaptureCommon {
  /** The tool name the agent asked for → `$mcp_tool_name`, sanitized as free text. */
  toolName: string
}

/** Payload for {@link PostHogMCP.captureInputRequired}. Emits `$mcp_input_required`. */
export interface InputRequiredCaptureData extends McpCaptureCommon {
  /** The tool that asked for input → `$mcp_tool_name`. */
  toolName: string
  /**
   * The round's `inputRequests` → `$mcp_input_requests` and
   * `$mcp_input_request_methods`: {@link PreparedToolResult.inputRequests}, or the
   * result's own. Pass it whole; the SDK drops `_meta` and `task` and redacts the rest.
   */
  inputRequests?: Readonly<Record<string, unknown>>
  /**
   * The request's `inputResponses`, as the client sent them, when it was itself a
   * retry that asks again → `$mcp_input_responses`. Only the user's choice
   * (`accept`, `decline`, or `cancel`) is captured, never the answers.
   */
  inputResponses?: Readonly<Record<string, unknown>>
  /**
   * The call's name and arguments → `$mcp_parameters` (sanitized + truncated).
   * Not the whole `params` of a retry, which holds what the user typed.
   */
  parameters?: unknown
  /** How long this round took, in milliseconds → `$mcp_duration_ms`. */
  durationMs?: number
}

/** Payload for {@link PostHogMCP.captureFeedback}. Emits `$mcp_feedback`. */
export interface FeedbackCaptureData extends McpCaptureCommon {
  /**
   * The parsed report (from {@link PreparedToolCall.feedbackReport}) →
   * `$mcp_feedback_*` properties, with the summary and details as `$mcp_intent`.
   */
  report: FeedbackReport
  /** The calling model id -> `$mcp_llm_model`. */
  llmModel?: string
  /** How the model id was obtained -> `$mcp_llm_model_source`. */
  llmModelSource?: MCPAnalyticsModelSource
}
