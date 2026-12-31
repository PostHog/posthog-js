# PostHog MCP package

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Documentation

- [MCP analytics docs](https://posthog.com/docs/mcp-analytics)

## Versioning

From 1.0.0, `@posthog/mcp` follows semver for its API and for the events it sends. A minor or patch release doesn't rename or remove a `$mcp_*` event or property, change its type, or change which requests send an event, so saved insights keep working across upgrades. It may add events and properties, and redact more of a captured value. The rules come from the [MCP analytics spec](https://github.com/PostHog/sdk-specs/blob/main/openspec/specs/mcp-analytics/spec.md), section "Event schema stability".

## MCP SDK versions

`@posthog/mcp` supports `@modelcontextprotocol/sdk` 1.26.0 or later and `@modelcontextprotocol/server` 2.0.0 or later. Releases before `@modelcontextprotocol/sdk` 1.32.0 and `@modelcontextprotocol/server` 2.3.0 have known security advisories, so upgrade to those versions or later. When `instrument()` sees a high-level `McpServer` from an older release, it logs one warning per process and keeps instrumenting the server. A low-level `Server` can't be checked, so it never gets the warning.

## Stateless & multi-pod servers

On stateless deployments the SDK mints the `Mcp-Session-Id` response header at `initialize`
as a token carrying the session id and client name/version. Clients replay the header on
every request, so any pod keeps `$session_id` and `$mcp_client_name`/`$mcp_client_version`
stable with no server-side store.

The SDK publishes no standalone `$identify` event. The `identify` callback runs on every request,
on any pod, and stamps `distinct_id` and `$set` onto each event it sends.

A custom event from `analytics.capture()` takes the session and identity of the request it
was captured in, even when requests overlap on one instance. That needs `AsyncLocalStorage`,
which Node, Bun, Deno, Vercel Edge and Cloudflare Workers with the `nodejs_compat` or
`nodejs_als` flag provide. Without it the SDK cannot tell requests apart, so it sends custom
events with a session of their own and no identity rather than another caller's, and logs one
warning.

### Streamable HTTP: set `enableJsonResponse: true`

The token is minted onto the `Mcp-Session-Id` **response** header from inside the `initialize`
handler, so it only reaches the client when the transport builds the response **after** the
handler runs — i.e. **JSON mode**. In **SSE (streaming) mode** `StreamableHTTPServerTransport`
flushes the response headers **before** the handler runs, so the minted header never lands and
behavior silently falls back to a session-per-request. This is a property of the transport, so
it applies to **every** Streamable-HTTP host — set `enableJsonResponse: true` (and use a fresh
transport per request):

```ts
// @modelcontextprotocol/sdk
new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })

// Cloudflare agents / createMcpHandler (SSE is the default)
createMcpHandler(server, { enableJsonResponse: true })

// @rekog/mcp-nest
McpModule.forRoot({ streamableHttp: { enableJsonResponse: true } })
```

### If you must stream (SSE)

Set the header yourself at the HTTP layer with the exported `encodeSessionId` (read `clientInfo`
from the `initialize` body) — the SDK decodes it either way:

```ts
import { MCP_SESSION_HEADER, encodeSessionId, newSessionId } from '@posthog/mcp'

// after parsing the POST body, before flushing headers:
if (body?.method === 'initialize' && !req.headers[MCP_SESSION_HEADER]) {
  res.setHeader(
    MCP_SESSION_HEADER,
    encodeSessionId({
      sessionId: newSessionId(),
      clientName: body.params?.clientInfo?.name,
      clientVersion: body.params?.clientInfo?.version,
    })
  )
}
```

Details: [docs/ARCHITECTURE.md §4](./docs/ARCHITECTURE.md).

### Flushing on per-request runtimes

Auto-captured events reach `posthog.capture()` asynchronously, after the handler's response is
built. On a runtime that freezes or exits after each request (serverless and edge functions,
Convex HTTP actions), await `analytics.flush()` before you return. It waits until every event the
server has captured so far is handed to `posthog-node`, then flushes the `posthog-node` queue:

```ts
const analytics = instrument(server, posthog)

const response = await handleRequest(request)
await analytics.flush()
return response
```

On a runtime with background work, such as Cloudflare Workers or Vercel, pass it to `waitUntil`
so the response doesn't wait: `ctx.waitUntil(analytics.flush())`.

An event is captured when its handler finishes. A JSON response is complete by then, but a streamed
(SSE) one is returned before the handler has run, so there `flush()` has nothing to wait for yet.
Return JSON (`enableJsonResponse: true`), or flush when the stream ends:

```ts
const response = await handleRequest(request)
if (!response.body) {
  await analytics.flush()
  return response
}
const { readable, writable } = new TransformStream()
const sent = response.body.pipeTo(writable).catch(() => undefined) // the client may disconnect
ctx.waitUntil(sent.then(() => analytics.flush()))
return new Response(readable, response)
```

It flushes the whole client, so events you capture on it yourself are sent too. It never rejects.
When `posthog.flush()` does, that goes to the `logger` option. posthog-node 6.x.x reports failed
deliveries through `posthog.on('error', ...)` instead. Which failed events are retried is up to
`posthog-node`.

## MCP TypeScript SDK v2

`instrument()` works on both SDK majors — `@modelcontextprotocol/sdk` v1 and
`@modelcontextprotocol/{core,server,client}` v2 — and on both the high-level `McpServer` and the
low-level `Server`. Shapes are detected at runtime, so neither major is a dependency here.

### Sessions and client identity on a v2 server

Protocol revision is a property of each **request**, not of the server: a v2 server serves both
`2025-11-25` and `2026-07-28` traffic, and the SDK is instrumented once for both.

- **On `2026-07-28`** there is no `initialize` and no session header — the revision removed
  protocol-level sessions, and this SDK will not mint one. Session correlation therefore comes from
  `enableConversationId`, which is **on by default**. Without it every request is its own `$session_id`.
  The `get_more_tools` and `send_feedback` virtual tools also use this handle, including calls handled
  by a fresh server instance.
- **On `2025-11-25`**, the session id and the client's name and version are exchanged once at
  `initialize`. If your server builds a fresh `McpServer` per HTTP request — which
  `createMcpHandler` does by default — the instance serving a later `tools/call` never saw that
  handshake. The SDK bridges it by minting the `Mcp-Session-Id` token described above, which the
  client replays on every request.

  **That token only reaches the client if the transport builds response headers _after_ the handler
  runs.** `@rekog/mcp-nest` with `enableJsonResponse: true` does; `createMcpHandler`'s legacy leg
  does not, and there is no setting we can reach from inside the server. On that leg, expect
  `$mcp_client_name` and `$mcp_client_version` to be absent for `2025-11-25` traffic — the protocol
  version still arrives, because clients send it on the `MCP-Protocol-Version` header of every
  request. A fetch-style handler can mint the token outside the server instead: wrap it in
  `withMcpSessionHeader`, as in the [Vercel `mcp-handler`](#vercel-mcp-handler) setup below.

### Client capabilities

On `2026-07-28` a client declares its capabilities on every request, in `_meta` under
`io.modelcontextprotocol/clientCapabilities`. Each event of that request records them as
`$mcp_client_capabilities`, a sorted array of names built from the object's keys, never its values:
`{"sampling": {"tools": {}}, "elicitation": {}}` becomes
`["elicitation", "elicitation.form", "sampling", "sampling.tools"]`. A request that declares an empty
object gets `[]`; a request without the key gets no property, which does not mean the client lacks
the capability. The value comes from that request alone, never from `initialize` or an earlier request,
and does not depend on `captureParameters`. It is not added to `$exception`, and host properties
cannot set it. MCP SDK v1 rejects a `2026-07-28` request over HTTP before any handler runs, so there
is no property on that path.

### Tools that ask for more input

A tool can return `inputRequired(...)` to ask the user for something, such as a confirmation, before
it runs. On `2026-07-28` the client gets that question (a "round"), asks the user, and sends the call
again with the answers. The round is not a tool call, so tool-call counts stay the same whether or not
a tool asks.

| Event                 | Sent for                             | What it says                                                                                                                            |
| --------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `$mcp_input_required` | Each round the client gets           | `$mcp_input_requests`, what the tool asks, and `$mcp_input_request_methods`, the kind of each request, such as `["elicitation/create"]` |
| `$mcp_tool_call`      | The retry that completes or fails it | `$mcp_input_responses`, what the user chose, such as `{"confirm": {"action": "accept"}}`                                                |

If the retry asks again, that is another `$mcp_input_required`. It carries the new question and the
user's last choice. Both events carry `$mcp_parameters`. In a custom dispatcher, pass only
the call's name and arguments as `parameters`: the whole `params` of a retry holds what the user typed.

What is kept out:

- **Answers.** Only the choice is sent: `accept`, `decline`, or `cancel`. What the user typed, the
  client's roots, and sampled messages are never sent.
- **Pre-filled values.** Every `default` in a form is removed.
- **Anything that is not a question to the user.** Only an elicitation is sent in full. For a sampling,
  roots, or custom request, only its `method` is sent, because a prompt can repeat the conversation.
- **`requestState`**, and a question's `_meta` and `task`. The call's own `_meta` stays in `$mcp_parameters`;
  remove it in `beforeSend` if you need to.
- **Personal data in a question.** Emails, phone numbers, card numbers, IP addresses, and US SSNs are
  removed from each `message`, which is then cut to 2,048 characters.
- **Credentials** anywhere in a question, its keys, and its methods, as in every captured value. That
  includes keys of known vendors, such as `sk-proj-...`, and `"password": "..."` inside JSON text.
  Values that look like a random key are hidden too. Keys and methods are cut to 256 characters.

A `2025-11-25` client cannot get a round, so the MCP SDK asks the user itself, inside the same call.
That whole exchange is one `$mcp_tool_call`. If the MCP SDK gives up, such as at its round cap, the call
is a failure with `$mcp_error_type: "input_required"`.

In a custom dispatcher, `prepareToolResult()` returns `inputRequests` when the result is a round.
Capture it with `captureInputRequired()`. Pass `inputResponses` to both methods as you received it; the
SDK keeps only the choices. With MCP SDK 2.x, a `setRequestHandler('tools/call', (request, ctx) => ...)`
handler finds them on `ctx.mcpReq.inputResponses`, not on `request.params`:

```ts
const { name, arguments: rawArgs } = request.params
const inputResponses = ctx.mcpReq?.inputResponses ?? request.params.inputResponses
// `_meta` as the client sent it: SDK 2.x moves the reserved keys onto the envelope.
const requestMeta = { ...ctx.mcpReq?._meta, ...ctx.mcpReq?.envelope }
const preparedCall = posthog.prepareToolCall(name, rawArgs, { originalTool, requestMeta })
let toolResult
let thrown
try {
  toolResult = await runTool(name, preparedCall.args)
} catch (error) {
  thrown = error
  toolResult = { content: [{ type: 'text', text: String(error) }], isError: true }
}
const prepared = posthog.prepareToolResult(toolResult, preparedCall)
const capture = {
  toolName: name,
  requestMeta,
  inputResponses,
  durationMs,
  sessionId: prepared.sessionId,
  conversationId: prepared.conversationId,
}
if (prepared.inputRequests) {
  posthog.captureInputRequired({ ...capture, inputRequests: prepared.inputRequests })
} else {
  posthog.captureToolCall({
    ...capture,
    intent: preparedCall.intent,
    isError: toolResult.isError === true,
    error: thrown,
  })
}
return prepared.result
```

If you pass a round to `captureToolCall()` by mistake, it warns once and sends nothing. With
`isError: true` it sends the failed call, without the round.

### Vercel `mcp-handler`

[`mcp-handler`](https://github.com/vercel/mcp-handler) builds a fresh `McpServer` for every request
and passes it to your callback, so call `instrument()` there. Wrap the handler in
`withMcpSessionHeader` to keep one session per client on the `2025-11-25` protocol: mcp-handler
streams the `initialize` response, so the session token has to be added outside the server.

```ts
// app/api/[transport]/route.ts
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import { PostHog, instrument, withMcpSessionHeader } from '@posthog/mcp'
import { z } from 'zod'
import { verifyToken } from './auth' // your token check, returning mcp-handler's AuthInfo

const posthog = new PostHog(process.env.POSTHOG_API_KEY!, { host: 'https://us.i.posthog.com' })

const handler = createMcpHandler((server) => {
  instrument(server, posthog, {
    // withMcpAuth puts the verified token on extra.http.authInfo
    identify: async (_request, extra) => {
      const auth = (extra?.http as { authInfo?: { clientId: string } } | undefined)?.authInfo
      return auth ? { distinctId: auth.clientId } : null
    },
  })
  server.registerTool('echo', { inputSchema: z.object({ text: z.string() }) }, async ({ text }) => ({
    content: [{ type: 'text', text }],
  }))
})

// Auth outermost and required, so a request without a valid token is rejected before anything reads its body.
const route = withMcpAuth(withMcpSessionHeader(handler), verifyToken, { required: true })
export { route as GET, route as POST }
```

`instrument()` may come before or after the tools are registered. Every request instruments a new
server, which is the same per-request cost the SDK v2 `createMcpHandler` already has.

### FastMCP

[FastMCP](https://github.com/punkpeye/fastmcp) builds a new server for every session, or for every
request when stateless, inside the framework. Hand `instrumentFastMCP` the `fastmcp` module before
you start the server, and every one of those servers is instrumented:

```ts
import * as fastmcp from 'fastmcp'
import { PostHog, getRequestHeaders, instrumentFastMCP } from '@posthog/mcp'

const posthog = new PostHog(process.env.POSTHOG_API_KEY!, { host: 'https://us.i.posthog.com' })

instrumentFastMCP(fastmcp, posthog, {
  identify: async (_request, extra) => {
    const token = String(getRequestHeaders(extra)?.authorization ?? '').replace(/^Bearer\s+/i, '')
    return token ? { distinctId: userIdForToken(token) } : null
  },
})

const server = new fastmcp.FastMCP({ name: 'my-server', version: '1.0.0' })
// server.addTool(...)
await server.start({
  transportType: 'httpStream',
  httpStream: { port: 8080, stateless: true, enableJsonResponse: true },
})
```

- Stateless servers need `enableJsonResponse: true` to keep one session per client, for the reason
  given in [Streamable HTTP](#streamable-http-set-enablejsonresponse-true).
- FastMCP's HTTP layer does not pass request headers to the server, so `instrumentFastMCP` puts the
  headers of the HTTP request back on `extra.requestInfo.headers` for your callbacks.
- FastMCP rewrites a thrown error to `Tool '<name>' execution failed: <message>`, and that is the
  `$mcp_error_message` you see.
- It hooks the module, so it covers every FastMCP server in the process with the same options.

### Fetch handlers (Effect, Hono, Workers)

When the MCP server is not built on the official SDK, or you only reach it through a fetch-style
handler, a `(request: Request) => Promise<Response>`, wrap the handler with `instrumentFetchHandler`.
It returns a handler of the same shape and captures the same events as `instrument()`: the analytics
parameters are added to `tools/list`, the conversation id to tool results, and calls the server
rejects (invalid params, for example) are recorded as failed calls.

With Effect's `McpServer` (`effect/ai`), turn the server layer into a web handler:

```ts
import { HttpRouter } from 'effect/http'
import { PostHog, instrumentFetchHandler } from '@posthog/mcp'

const posthog = new PostHog(process.env.POSTHOG_API_KEY!, { host: 'https://us.i.posthog.com' })

// McpLive: your layer built with McpServer.layerHttp and your toolkits
const { handler, dispose } = HttpRouter.toWebHandler(McpLive)
export const fetch = instrumentFetchHandler(handler, posthog)
```

Hono and Cloudflare Workers already have one. Extra arguments such as `env` and `ctx` are passed through:

```ts
// Hono
export default { fetch: instrumentFetchHandler(app.fetch, posthog) }

// Workers, where handler is your (request, env, ctx) => Response
export default { fetch: instrumentFetchHandler(handler, posthog) }
```

- The wrapper reads the JSON-RPC request, so keep your auth check outside it, as with
  `withMcpSessionHeader`. It reads only a `POST` with a JSON `content-type` and a body of at most
  1 MiB; other requests, such as uploads, reach the handler without the wrapper reading their body.
  Requests it does not trace (notifications, `GET`, `DELETE`, larger bodies) reach the handler
  untouched, and so does every request it does not change. When it strips the analytics
  arguments from a `tools/call`, the new `Request` keeps the original's own properties, such as
  `auth`, and `cf`.
- Your callbacks get the request headers at `extra.requestInfo.headers`, and `getRequestHeaders`
  reads them.
- Streamed (SSE) responses are passed through as they arrive. Only the reply to the request is
  held back until its event is captured.
- A stateless server gets the session token at `initialize`, for JSON and SSE responses alike.
- Errors the handler throws are thrown to your caller, and recorded as a failed call.

### Reading request headers in a callback

If your `identify`, `intentFallback`, `eventProperties` or `beforeSend` reads HTTP headers, it has
to change. The two majors put the request in different places and in different shapes: v1 attaches
a plain object at `extra.requestInfo.headers`, v2 attaches the WHATWG `Request` at `extra.http.req`,
whose `headers` only answers to `.get()`. A v1-shaped read returns `undefined` on v2 — an
`identify()` written that way returns `null` and every event goes anonymous.

The SDK hands your callback whatever the MCP SDK handed it, unchanged; it does **not** fake a v1
shape on v2, because a partially synthesised `requestInfo` is a more convincing lie than an absent
one. Read headers through the exported helper instead, which handles both majors, lowercases keys,
and duck-types `Headers` so it also works on edge runtimes:

```ts
import { getRequestHeaders } from '@posthog/mcp'

identify: async (request, extra) => {
  const auth = getRequestHeaders(extra)?.['authorization'] // v1 and v2
  // ...
}
```

### What `$mcp_intent` records, and how to turn it off

`context` defaults to **on**: the SDK adds a `context` parameter to every tool it advertises, asks
the agent to say why it is calling, and records the answer as `$mcp_intent`. It is stripped before
your tool runs wherever the SDK can confirm the parameter is its own.

On a server that builds a fresh instance per HTTP request — `createMcpHandler`, or `@rekog/mcp-nest`
in its stateless mode — that confirmation is not available: ownership is learned while serving
`tools/list`, and the instance handling a `tools/call` never served one. There the SDK records the
argument but does **not** strip it, because deleting an argument your tool declared would cost you
the call, while an extra key usually costs nothing.

What matters is instance lifetime, not statelessness. A server that is stateless at the transport
(`sessionIdGenerator: undefined`) but keeps one long-lived server object learns ownership from the
first `tools/list` and keeps it, so none of the above applies to it.

An extra key is not free for a tool that validates strictly (a `.strict()` Zod object, or
`additionalProperties: false` enforced by the handler): it rejects the call. A low-level server that
can look up its own tools can resolve ownership without a listing. Return the tool's input schema
as registered, before PostHog preparation, and the SDK strips the arguments it owns on every
instance. It never strips a parameter that the returned schema declares. Returning `undefined`
keeps the behavior above.

```ts
instrument(server, posthog, {
  resolveOriginalTool: (toolName) => {
    const tool = myToolRegistry.get(toolName)
    return tool ? { inputSchema: tool.inputSchema } : undefined
  },
})
```

The consequence worth knowing: if **your own** tool declares a parameter named `context` and the SDK
cannot tell that it is yours, its value is recorded as `$mcp_intent`. It never leaves your project,
and it is capped at 2048 characters. Two ways out, both one line:

```ts
instrument(server, posthog, { context: false }) // no injection, no capture

instrument(server, posthog, {
  // keep it, drop the property
  beforeSend: (event) => {
    delete event.properties.$mcp_intent
    return event
  },
})
```

`intentFallback` is the third option: supply the intent yourself when the agent did not send one.

Whatever the agent narrates, the SDK redacts structured personal identifiers — email addresses, phone
numbers, IPv4/IPv6 addresses, Luhn-valid card numbers, and US SSNs — from `$mcp_intent` before it is
sent. This is always on and needs no configuration. It is best-effort for those well-defined shapes,
not for free-form personal data such as names or postal addresses, which a regex cannot catch without
over-redacting ordinary prose. It applies to narrated text, such as `$mcp_intent` and the question in
[a tool's request for input](#tools-that-ask-for-more-input): structured tool `arguments` and results
are left as-is, because the same shapes are often legitimate data there. If you need a stronger
guarantee, `context: false` and the `beforeSend` hook above remain the ways to drop the field entirely.

### Defaults and opt-outs

A high-level `McpServer` mirrors the handle into `structuredContent` on a fresh instance per request too, because it reads what `tools/list` declares from its live tool registry. On MCP SDK v1 this covers only output schemas written as a Zod 4 (4.2 or later) object such as `z.object({...})`. A Zod 3 schema or a raw shape like `{ ok: z.boolean() }` is converted by code this package cannot reproduce exactly, so a fresh v1 instance delivers the handle for it through `content` only. Only an object output schema with no key constraints gets the field: `additionalProperties` may be `false`, `true` or absent. Schemas with a schema-valued catch-all (`.catchall()`, or Zod 4 `z.looseObject` and `.passthrough()`, which emit `additionalProperties: {}`), a root `$ref` or one that can reach the root, `propertyNames`, `patternProperties`, `maxProperties` and similar keywords keep the handle in `content` only. When you upgrade from a version before this behavior, a client that listed tools against a server still on the old version cached an output schema without `_mcp_instructions`. If its next call reaches an upgraded server, a client that validates `structuredContent` strictly rejects the result until it lists tools again. Restart or drain client sessions during the rollout if that matters. On fresh low-level instances, tools with an `outputSchema` deliver new handles through `content` only. Clients that consume only `structuredContent` will not echo those handles, so correlation is not guaranteed for that combination. Unknown ownership can also cause a prompt-back block to be appended for a schema that discovery would not extend; disable `enableConversationId` if that contract is unsuitable.

A valid echoed conversation handle takes precedence over transport sessions. A request that already carries a transport session or a PostHog session token does not mint a new handle or append a prompt-back block. Requests carrying neither use the conversation fallback.

Some MCP clients name the conversation in each tool call's `params._meta`. The SDK reads each key
only from a request whose `User-Agent` or client name identifies that client, and derives
`$session_id` from it ahead of any conversation handle or transport session:

| Client               | `_meta` key              | Recognized by                                                                                       |
| -------------------- | ------------------------ | --------------------------------------------------------------------------------------------------- |
| ChatGPT              | `openai/session`         | `User-Agent` `openai-mcp/<version> (ChatGPT…)`                                                      |
| Other OpenAI clients | `openai/session`         | `User-Agent` starting `openai-mcp/`                                                                 |
| Codex                | `sessionId`              | `User-Agent` `codex-mcp-client/…` or client name `codex-mcp-client`                                 |
| VS Code              | `vscode.conversationId`  | `User-Agent` `Visual Studio Code/…` or that client name                                             |
| Claude               | `com.anthropic/session`  | `User-Agent` `Claude-User` or `claude-code/…`, or client name `Anthropic/ClaudeAI` or `claude-code` |
| Cursor               | `gen_ai.conversation.id` | `User-Agent` `Cursor/…`, or client name `Cursor` or `cursor-vscode`                                 |

The first row that recognizes a request wins. ChatGPT sends its id on every call, so its
`tools/list` has no `conversation_id` argument and its results get no handle, even with
`enableConversationId` on. The other clients keep the handle for calls that carry no id. Each event records which source grouped it in `$mcp_session_source`:
`host` (your `sessionId` option), `client_metadata`, `conversation`, `transport`, or `generated`.

Intent, model capture, conversation correlation, exception capture, and `$mcp_initialize` are
enabled by default. Missing-capability reporting and feedback collection remain disabled.

```ts
instrument(server, posthog, { captureModel: false, enableConversationId: false })
```

Model capture adds an optional `llm_model` argument to compatible tool schemas. Strict-schema
clients see the new field. Set `captureModel: false` to leave schemas untouched. Conversation correlation adds an optional
`conversation_id` argument and returns a handle in eligible tool results. Clients must echo that
handle to group later calls; calls without it mint new handles. Set `enableConversationId: false`
to retain transport-based session grouping and unchanged response content. Custom `PostHogMCP`
dispatchers also enable model capture and conversation correlation by default.
The reasoning behind these defaults is in [ADR-0013](./docs/adr/0013-analytics-capture-is-on-by-default.md).

Set `sendInitializeEvent: false` to stop sending `$mcp_initialize`. Many clients reconnect before
every few tool calls, so this event can outnumber `$mcp_tool_call`. Nothing else changes in what
the SDK sends: tool calls keep their sessions and client identity. In PostHog, MCP onboarding and
the users and sessions tiles of the default MCP dashboard read `$mcp_initialize`. They show no data
while the option is off.

```ts
instrument(server, posthog, { sendInitializeEvent: false })
```

Set `sendToolsListEvent: false` to stop sending `$mcp_tools_list`. Nothing else changes: tools keep
their injected arguments, and the virtual tools stay listed.

### Turn off payload capture

Tool arguments, results and error messages are captured by default. A server whose tools carry
data it must not send turns each one off:

```ts
instrument(server, posthog, {
  captureParameters: false,
  captureResponses: false,
  captureErrorMessages: false,
})
```

| Option                 | When `false`                                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `captureParameters`    | No event carries `$mcp_parameters`. Argument names (`$mcp_input_keys`), intent, model and conversation id are still captured.                                                                                                                                                               |
| `captureResponses`     | No event carries `$mcp_response`: tool results, resource listings, and the `initialize` result. A `tools/list` event keeps its result envelope (`nextCursor`, `_meta`), never the tools. Each request in `$mcp_input_requests` keeps only its `method` and, for an elicitation, its `mode`. |
| `captureErrorMessages` | `$mcp_error_message` and the `$exception` value are `Tool <name> returned an error`, or `tools/list returned an error` for a failed listing. The failure, `$mcp_error_type` and `$mcp_error_status` are still captured.                                                                     |

An option that is off skips the work, not only the property: the SDK does not serialize, sanitize
or truncate that payload, so a large result adds nothing to the call. `beforeSend` runs after that
work, so use it to edit a payload you still want and these options to leave one out.

A tool error often repeats its arguments, and an `isError` result's content is part of
`$mcp_response`. To keep argument values out of failures, turn all three off.

A `PostHogMCP` client sends the `parameters` and `response` you pass, so leave them out to withhold
them. Its `captureErrorMessages` option works as above: the `error` you pass keeps its type and
stack, and its text is replaced.

### Identifying the deployed server build

MCP advertises a server version, but it does not define an exact build identifier. Pass an immutable
Git commit SHA, release ID, or container digest once during setup. The SDK adds it to every MCP event
as `$mcp_server_build`.

```ts
instrument(server, posthog, { serverBuild: process.env.GIT_SHA })

const customDispatcherClient = new PostHogMCP(process.env.POSTHOG_PROJECT_TOKEN, {
  serverBuild: process.env.GIT_SHA,
})
```

Omit `serverBuild` when the deployment does not provide a reliable value.
`PostHogMCP` also adds the build to custom events from its inherited `capture()` and `captureImmediate()` methods.

### Per-event options (`eventOptions`)

`eventOptions` sets posthog-node per-event options, such as `process_person_profile`, on MCP events.
Give `instrument()` a callback for every auto-captured event, or pass `eventOptions` per call to
`analytics.capture()` and to the `PostHogMCP` capture methods. The callback runs only for
auto-captured events, since `analytics.capture()` has no request to pass it. A failed call's
`$exception` event gets the same options.

```ts
const analytics = instrument(server, posthog, {
  // Process persons for anonymous sessions too
  eventOptions: (request, extra) => ({ process_person_profile: true }),
})

await analytics.capture({ event: 'report_exported', eventOptions: { process_person_profile: false } })

posthogMCP.captureToolCall({
  toolName: 'search_docs',
  sessionId,
  eventOptions: { process_person_profile: true },
})
```

Events from a session with no resolved identity are personless by default: they carry the
`process_person_profile: false` option. An explicit `process_person_profile` in `eventOptions` wins
over that default.

`beforeSend` receives the options as `event.options` and can change them. The SDK sends what it
returns. On posthog-node 6.x.x, the client's own `beforeSend` sees them too. posthog-node 5.x.x has no
per-event options, so the SDK sends the known options the way that version reads them and drops
other keys. `PostHogMCP.capture()` is posthog-node's own `capture()`, so it takes posthog-node's
`options` field instead of `eventOptions`.

### Properties from a tool's result (`resultProperties`)

`resultProperties` adds properties derived from a tool's result, such as a domain status in
`structuredContent` or how many items the result held, to that `$mcp_tool_call` event, so you can
keep them without keeping `$mcp_response`:

```ts
instrument(server, posthog, {
  resultProperties: ({ toolName, result }) => {
    if (toolName !== 'search_slots') {
      return null
    }
    const slots = (result as { structuredContent?: { status?: string; slots?: unknown[] } }).structuredContent
    return { search_status: slots?.status ?? null, slot_count: slots?.slots?.length ?? 0 }
  },
  // Keep the derived facts, drop the payload itself
  beforeSend: (event) => {
    delete event.properties.$mcp_response
    return event
  },
})
```

`eventProperties` and `resultProperties` cannot set a property the SDK owns: a key starting with
`$mcp_` or `$exception_`, or `$session_id`, `$set`, `$groups`, `$process_person_profile`,
`$debug_images`, or `$cymbal_errors`. The SDK ignores those keys and keeps the rest. Set person properties
and groups per request through `identify` (`properties`, `groups`), person processing through
`eventOptions`, and change the rest in `beforeSend`. Their values get the size limits and the
credential redaction of `$mcp_response`, except its check for random-looking keys, so ids such as
a Clerk `user_…` or an auth0 id are sent as returned.

### Errors you expect (`classifyError`)

Some errors are part of how a server works: a rate limit, a record that does not exist, arguments the
agent must fix. `classifyError` marks them, so they stop counting as failures in PostHog:

```ts
instrument(server, posthog, {
  classifyError: ({ errorType, error }) => {
    if (error instanceof RecordNotFoundError) {
      return { errorType: 'not_found', expected: true }
    }
    if (errorType === 'validation') {
      return { expected: true }
    }
  },
})
```

It runs once for each tool call that throws or returns an `isError` result. `error` is what the tool
threw, or else the `isError` result. `errorType` sets `$mcp_error_type`, and `expected` sets
`$mcp_error_expected`. An expected error keeps `$mcp_is_error: true` and is still sent to error
tracking, so you can still find it. The callback must return synchronously. If it throws, the event is
sent as if there were no classifier, and the client still gets the tool's response. Treat `error` as
read-only: the client gets that same object.

With `PostHogMCP`, pass `errorType` and `errorExpected` to `captureToolCall()` instead.

### What `$mcp_llm_model` records, and when it stays empty

`captureModel` is **on** by default. The SDK records the best model id visible to the
server as `$mcp_llm_model`. Recognized client metadata wins with source `client_metadata`. Otherwise,
the SDK injects an optional `llm_model` parameter and records the answer with source `self_reported`.

MCP does not standardize or attest model identity. Client metadata and self-report are both
unverified. Use the value to spot degradation across models, never for billing or access control.
Missing, blank, and `unknown` values are recorded as nothing.

The recognized metadata path is Codex's `x-codex-turn-metadata.model` field inside request `_meta`.
Other clients keep using self-report until they expose a stable model field.

Like `context`, self-report follows the ownership rule of ADR-0011: reading `llm_model` fails
open where the SDK cannot tell who declared it, stripping it requires proof that the SDK did:

- `instrument(server)` on a high-level `McpServer` resolves ownership for your registered tools per
  request from the live tool registry, so those work even on a fresh instance.
- The `get_more_tools` virtual tool works on any instance and on either server type: the SDK writes
  that descriptor itself, so what it declares is known without a listing.
- Instrumenting a low-level `Server` learns ownership while serving `tools/list`. A fresh instance
  that never served one — `createMcpHandler`, or `@rekog/mcp-nest` in its stateless mode — has no
  answer, so it records `llm_model` as the self-reported model and strips nothing, unless
  `resolveOriginalTool` supplies the tool's schema (see `$mcp_intent` above). Return the schema as
  your `tools/list` advertises it: ownership follows the same rule as a served listing, and a
  listing served on the instance wins. A Zod schema is read the way the MCP SDK advertises it, so a
  union, record or refined object lists as an empty object, gains the injected fields and has them
  stripped; a host that lists its own JSON Schema (an `anyOf`, say) returns that schema. A tool that
  declares its own `llm_model` on such an instance is therefore recorded under `$mcp_llm_model`
  until a listing says otherwise; `captureModel: false` or dropping the property in `beforeSend`
  are the escapes. The SDK never replays your listing handler on the call path to find out.

As with `context`, what matters is instance lifetime rather than statelessness: a transport-stateless
server (`sessionIdGenerator: undefined`) that keeps one long-lived server object learns ownership
from the first `tools/list` and keeps it.

For a custom dispatcher, `PostHogMCP` enables model capture and conversation correlation by default.
`prepareToolList()` injects the analytics fields and records ownership by tool name.
`prepareToolCall()` removes SDK-owned arguments and resolves the conversation and session.
`prepareToolResult()` returns the result to send and the final values to capture. Pass the original
tool descriptor on each call so this also works when `tools/list` and `tools/call` reach different
server replicas:

```ts
const posthog = new PostHogMCP(process.env.POSTHOG_PROJECT_TOKEN)

const tools = posthog.prepareToolList(serverTools)
const originalTool = serverTools.find((tool) => tool.name === toolName)
const requestMeta = request.params?._meta
const preparedCall = posthog.prepareToolCall(toolName, rawArgs, {
  originalTool,
  requestMeta,
  sessionId: transportSessionId,
})
let toolResult
let thrown
try {
  toolResult = await dispatch(toolName, preparedCall.args)
} catch (error) {
  thrown = error
  toolResult = { content: [{ type: 'text', text: String(error) }], isError: true }
}
const preparedResult = posthog.prepareToolResult(toolResult, preparedCall)

posthog.captureToolCall({
  toolName,
  requestMeta,
  llmModel: preparedCall.llmModel,
  llmModelSource: preparedCall.llmModelSource,
  sessionId: preparedResult.sessionId,
  sessionSource: preparedResult.sessionSource,
  conversationId: preparedResult.conversationId,
  isError: toolResult.isError === true,
  error: thrown,
})

return preparedResult.result
```

A persistent single-process dispatcher can omit `originalTool` after it has prepared its tool list.
Pass `requestMeta` whenever the request supplies `_meta`, to `prepareToolCall` and to the capture
method that sends the event: every capture method accepts it and records the capabilities the request
declares as `$mcp_client_capabilities`. Pass `_meta` as the client sent it, reserved
`io.modelcontextprotocol/*` keys included. MCP TypeScript SDK v2 moves those keys out of `_meta` onto
`ctx.mcpReq.envelope` before your handler runs, so there pass
`{ ...ctx.mcpReq._meta, ...ctx.mcpReq.envelope }`. Pass `headers` (plus `clientInfo` from a
handshake bound to the request, if you hold one) so the SDK can recognize the client; this enables
recognized client metadata and client conversation ids without changing the arguments sent to the
tool. Pass the same `headers` to `prepareToolList`. Pass an existing transport or request session as
`sessionId`: a PostHog session token gives the session inside it, and any other id is hashed into a
`ses_` id, as `instrument()` does. A client conversation id or a valid echoed conversation handle
takes precedence. Otherwise, the existing session prevents a new handle from being minted. On a
one-client connection such as stdio, pass a `connectionKey` you keep for the connection's lifetime
instead: the SDK gives it a session and rotates it on the first call that arrives 30 minutes or more
after the previous one ended. A call holds the session open until its result is prepared, so call
`prepareToolResult` for failed calls too, with the `preparedCall` object unchanged. For `captureInitialize`, `captureToolsList`, and other
events outside a tool call, spread `posthog.resolveSession({ sessionId, connectionKey })` into the
capture so they share the tool calls' session. Set `enableConversationId: false` on `PostHogMCP` to keep
the previous custom-dispatcher behavior.

### Collecting agent feedback (`send_feedback`)

`collectFeedback` is **off** by default. Turn it on and the SDK advertises a `send_feedback` virtual
tool: an honest, general feedback channel from the agent to your team. The tool description lists
a capability the agent needed that no tool provides first, and also invites reports about a tool
that failed or misled the agent, and praise. Every call emits one `$mcp_feedback` event — never a
`$mcp_tool_call` — with `$mcp_feedback_type`, `$mcp_feedback_summary`, and the other
`$mcp_feedback_*` properties; the summary and details double as `$mcp_intent`. The agent receives an
acknowledgement that says exactly what happened: the report was recorded, no tools were added.

```ts
instrument(server, posthog, {
  collectFeedback: {
    // All fields optional; `collectFeedback: true` uses the defaults.
    toolName: 'send_feedback',
    extraProperties: {
      product_area: { type: 'string', description: 'The product or feature the feedback is about.' },
    },
    extraRequired: ['product_area'],
    onFeedback: async (report) => {
      await myFeedbackBackend.record(report) // report.extras.product_area, report.raw, ...
      return 'Thanks - your feedback reached the team.' // replaces the default acknowledgement
    },
  },
})
```

Host-declared `extraProperties` are merged into the advertised schema and captured as
`$mcp_feedback_<key>` (sanitized and bounded like every captured value). Arguments the agent invents
beyond the schema are never captured — they reach `onFeedback` via `report.raw` only. A key that
collides with a core field fails at configuration time. Free-text fields go through the same PII
redaction as `$mcp_intent`.

`onFeedback`'s returned string replaces the acknowledgement and is captured as `$mcp_response`
through the generic sanitize pipeline only — it does not get the structured-PII redaction applied to
`$mcp_feedback_summary`/`details`, so don't echo the agent's raw report text back in it.

On the custom-dispatcher path, configure the tool on the `PostHogMCP` constructor and route reports
yourself (`onFeedback` does not apply there):

```ts
const posthog = new PostHogMCP(process.env.POSTHOG_PROJECT_TOKEN, {
  collectFeedback: { toolName: 'send_feedback' },
})

// tools/list handler
return { tools: posthog.prepareToolList(myTools, { collectFeedback: true }) }

// tools/call dispatcher
const originalTool = myTools.find((tool) => tool.name === name)
const requestMeta = request.params?._meta
const preparedCall = posthog.prepareToolCall(name, rawArgs, { originalTool, requestMeta })
if (preparedCall.isFeedback) {
  await myFeedbackBackend.record(preparedCall.feedbackReport!)
  const preparedResult = posthog.prepareToolResult(sendFeedbackResult(), preparedCall)
  posthog.captureFeedback({
    report: preparedCall.feedbackReport!,
    requestMeta,
    sessionId: preparedResult.sessionId,
    conversationId: preparedResult.conversationId,
    ...identity,
  })
  return preparedResult.result
}
```

`originalTool` must come from the application's tool list before `prepareToolList()` adds PostHog's
virtual tools. This lets a real application tool with the configured feedback name win, including
when `tools/list` and `tools/call` reach different server replicas.

`send_feedback` covers what `reportMissing` covers — a capability gap is
`feedback_type: "missing_capability"` — so new integrations should enable only `collectFeedback`.
`reportMissing` and its `$mcp_missing_capability` event stay unchanged for existing users; enabling
both advertises both tools. Like `get_more_tools`, a real tool that already uses the configured name
wins: the SDK warns, skips injection, and delegates calls to the real handler.

On a paginated catalogue (a `tools/list` response with a `nextCursor`), `instrument()` injects
its virtual tools (`send_feedback` and `get_more_tools`) on the first page only — the page every
client reads, including clients that never follow `nextCursor` — so a compliant client's
concatenated list carries each once. "First page" means a `tools/list` request with no cursor; an
empty string is a valid cursor, so `cursor: ""` is a continuation page. Hosts using
`prepareToolList()` directly own this rule themselves: pass `reportMissing: true` and
`collectFeedback: true` only for the first page.

Name collisions are detected on the first page only. A real tool named `send_feedback` (or
`get_more_tools`) on the first page wins: the SDK warns, skips injection, and forwards its calls. A
real tool that only appears on a **later** page is not detected up front — the SDK's virtual tool is
injected and intercepts calls to the name, so the real tool is shadowed and a concatenated listing
carries the name twice. The SDK logs a warning when a client fetches the colliding page, but the fix
is yours: rename the SDK's tools with `collectFeedback: { toolName: "..." }` and the
`missingCapabilityToolName` option.

### If you switched to `instrument(server.server)`

Before v2 support landed, the compatibility gate rejected high-level v2 servers, and the usual
workaround was to instrument the underlying low-level server. `instrument(server)` now works, so
you can go back to the documented call.

Whether the workaround costs you anything depends on your stack: instrumenting the low-level server
skips the high-level tool registry, so tool descriptions and callback-level wrapping come only from
what is advertised over `tools/list`. If your framework never calls `registerTool()` — `@rekog/mcp-nest`
does not — the registry is empty and the two calls behave the same.

## Library identity (`$lib`)

`instrument()` and `PostHogMCP` label the whole posthog-node client: every event it captures afterwards reports `$lib` `posthog-node-mcp` and `$lib_version` set to the `@posthog/mcp` version, not only the `$mcp_*` events. So:

- Give MCP analytics its own `PostHog` client if your app also captures other events.
- With posthog-node 6.x.x, events the client captured before `instrument()` keep `posthog-node`, except an exception it was still building. With posthog-node 5.x.x, an event captured just before `instrument()` can get the MCP label too.
- With posthog-node 6.x.x, a `$lib` you set on an event, in a context or with `register()` wins over the label. Set `$lib_version` too, or the event is sent without one.
- To find MCP traffic, filter on `$mcp_*` events or `$mcp_source = 'posthog_mcp_analytics'` rather than `$lib`.

## Developing locally

To test local changes in a consumer app (e.g. a dummy MCP server), symlink **both**
`@posthog/mcp` and its `posthog-node` peer from this monorepo into the app — run from the
app's directory:

```bash
mkdir -p node_modules/@posthog   # in case the app has no other @posthog/-scoped deps yet
ln -s /absolute/path/to/posthog-js/packages/mcp  node_modules/@posthog/mcp
ln -s /absolute/path/to/posthog-js/packages/node node_modules/posthog-node
```

Then keep a watch build running and restart the app after each change:

```bash
cd /absolute/path/to/posthog-js/packages/mcp && pnpm dev   # rebuilds dist/ on save

# in the app (e.g. dummy mcp), after each rebuild:
npm start                                                  # Node caches dist/ at startup, so restart to pick it up
```

- **`npm install` in the app replaces both symlinks with published copies** — re-create them if you run it.

## Run tests

```bash
cd packages/mcp && pnpm test:unit
```
