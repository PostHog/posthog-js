# @posthog/mcp

## 1.17.1

### Patch Changes

- [#6311](https://github.com/PostHog/posthog-js/pull/6311) [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31) Thanks [@Abitamim](https://github.com/Abitamim)! - Correctly classify Windows dependencies and application folders ending in `_node_modules` in Node.js exception stack traces.
  (2026-12-30)
- Updated dependencies [[`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d), [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31)]:
  - @posthog/core@1.74.9
  - posthog-node@6.14.1

## 1.17.0

### Minor Changes

- [#5966](https://github.com/PostHog/posthog-js/pull/5966) [`9d94bc9`](https://github.com/PostHog/posthog-js/commit/9d94bc92f14dc26dba1e7c54b82ff8389639a728) Thanks [@lucasheriques](https://github.com/lucasheriques)! - `eventProperties` and `resultProperties` follow one set of rules. Both ignore keys the SDK owns: any starting with `$mcp_` or `$exception_`, and `$session_id`, `$set`, `$groups`, `$process_person_profile`, `$debug_images`, `$cymbal_errors`. This changes what an `eventProperties` caller can set: it could replace `$mcp_*` properties, `$session_id` and `$set`, and its `$process_person_profile` chose person processing. The `logger` names each ignored key. Set person properties and groups through `identify` now, person processing through `eventOptions`, and change the rest in `beforeSend`. A return that is not a key-value object (an array, a string) is logged and adds nothing, where it used to become numbered keys. Values get the size limits and the credential redaction `$mcp_response` gets, except the check for random-looking keys, so ids such as a Clerk `user_…` or an auth0 id are sent as returned. This holds whatever `captureParameters`, `captureResponses` and `captureErrorMessages` say. Every captured payload, `$mcp_parameters`, `$mcp_response` and `identify` properties in `$set` included, now sends what an object's `toJSON` returns, as serializing it would, instead of its own fields.
  (2026-12-28)

### Patch Changes

- Updated dependencies [[`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6)]:
  - @posthog/core@1.74.6

## 1.16.3

### Patch Changes

- [#6293](https://github.com/PostHog/posthog-js/pull/6293) [`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16) Thanks [@ayannabansal](https://github.com/ayannabansal)! - Exceptions thrown from a file whose path contains a literal % sign keep their stack trace
  (2026-12-23)
- Updated dependencies [[`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16)]:
  - @posthog/core@1.74.3
  - posthog-node@6.13.4

## 1.16.2

### Patch Changes

- [#6248](https://github.com/PostHog/posthog-js/pull/6248) [`4e06f55`](https://github.com/PostHog/posthog-js/commit/4e06f55d76354ab67bd4dd38eee63bde31e6afa2) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - fix: return the conversation_id inside a single JSON-object tool result instead of as a second content block, which some clients (Gemini) drop
  (2026-12-17)

## 1.16.1

### Patch Changes

- [#6217](https://github.com/PostHog/posthog-js/pull/6217) [`b0267ee`](https://github.com/PostHog/posthog-js/commit/b0267eea8492e7016c2276b0a4959c27617e6264) Thanks [@lucasheriques](https://github.com/lucasheriques)! - `withMcpSessionHeader` now mints the session token for a 2025-era `initialize` that carries an `mcp-method: initialize` header, as `mcp-remote` and other newer client libraries send. Before, those clients showed up as "Other" with a new session on every request.
  (2026-12-16)

## 1.16.0

### Minor Changes

- [#6052](https://github.com/PostHog/posthog-js/pull/6052) [`5c8a0d2`](https://github.com/PostHog/posthog-js/commit/5c8a0d26e2f126bec401967c83dce21fb815adc0) Thanks [@rahulsjha](https://github.com/rahulsjha)! - feat: add `instrumentFetchHandler(handler, posthog)` to capture MCP analytics for a server served through a fetch handler, such as Effect's `HttpRouter.toWebHandler`, Hono or Cloudflare Workers
  (2026-12-16)

### Patch Changes

- Updated dependencies [[`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb), [`7b3efa0`](https://github.com/PostHog/posthog-js/commit/7b3efa04499a48c7aaa9f28b3774d09b6513bf46), [`cbb0476`](https://github.com/PostHog/posthog-js/commit/cbb04764a2f3d3b684f1b6096b00df3f08521858), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3)]:
  - @posthog/core@1.73.5
  - posthog-node@6.10.1

## 1.15.1

### Patch Changes

- [#6173](https://github.com/PostHog/posthog-js/pull/6173) [`fa6f5fd`](https://github.com/PostHog/posthog-js/commit/fa6f5fd20ef3c9a344655435e113429a583e532f) Thanks [@abhiramshaji-cyber](https://github.com/abhiramshaji-cyber)! - `posthog.shutdown()` now waits for MCP captures still inside an async `beforeSend`, so `instrumentFastMCP` hosts no longer lose them. This needs posthog-node 5.8.1 or later for `shutdown()`, and 5.39.2 or later for hosts that only call `posthog.flush()`.
  (2026-12-13)

## 1.15.0

### Minor Changes

- [#6147](https://github.com/PostHog/posthog-js/pull/6147) [`f762d4f`](https://github.com/PostHog/posthog-js/commit/f762d4fb9b0435711b5e7517dd3eeee97cf25a4a) Thanks [@gesh](https://github.com/gesh)! - Record the capabilities a request declares in `_meta` (`io.modelcontextprotocol/clientCapabilities`, MCP revision 2026-07-28) as `$mcp_client_capabilities` on every MCP event of that request, and accept `requestMeta` on every `PostHogMCP` capture method.
  (2026-12-11)

## 1.14.3

### Patch Changes

- [#6135](https://github.com/PostHog/posthog-js/pull/6135) [`2995a15`](https://github.com/PostHog/posthog-js/commit/2995a15b610140787691f20d8ed1ffa5797d5af6) Thanks [@AyobamiH](https://github.com/AyobamiH)! - An `isError` tool result whose text starts with an error name, such as `TypeError: ...`, is now reported with type `Error` and its full text, the same as when error-message capture is off. Error-tracking groups for these failures may change after upgrading.
  (2026-12-10)

## 1.14.2

### Patch Changes

- [#6126](https://github.com/PostHog/posthog-js/pull/6126) [`bfb4c35`](https://github.com/PostHog/posthog-js/commit/bfb4c3575d4b837ffb4bd832c0063cc0948c21f5) Thanks [@marandaneto](https://github.com/marandaneto)! - `instrument()` now logs a warning when a high-level `McpServer` comes from an MCP SDK release with known security advisories (`@modelcontextprotocol/sdk` before 1.32.0 or `@modelcontextprotocol/server` before 2.3.0). Instrumentation still proceeds, and the supported peer versions are unchanged.
  (2026-12-10)

## 1.14.1

### Patch Changes

- [#6099](https://github.com/PostHog/posthog-js/pull/6099) [`9fb10dd`](https://github.com/PostHog/posthog-js/commit/9fb10dd82ff0e08963cd6991bf1bf4b5f57ace88) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Stop masking lowercase names with a number in them, such as `orders_shipped_within_30_days` or `checkout_latency_seconds_p95`, as random keys in `$mcp_parameters`, `$mcp_response` and `$mcp_intent`. A lowercase value of up to 256 characters is now kept when each part is a word of up to 16 letters, one letter and a number (`p95`), a number (`30`), or a number of up to four digits with a short unit (`7d`). Lowercase passphrases and keys whose numbers are separate words, such as `vortex-17-jigsaw-quartz`, have the same shape and are now captured too. Uppercase values, passphrases with digits on their words, mixed-case keys and capitalized passphrases are masked as before.
  (2026-12-07)
- Updated dependencies [[`9acf4e3`](https://github.com/PostHog/posthog-js/commit/9acf4e365f27ef0cbf7f36ae53a6fac6fbd916c8)]:
  - posthog-node@6.8.1

## 1.14.0

### Minor Changes

- [#6075](https://github.com/PostHog/posthog-js/pull/6075) [`e65eeb5`](https://github.com/PostHog/posthog-js/commit/e65eeb57eb1f86e5311563ea543760a95b6459a8) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add `captureParameters`, `captureResponses` and `captureErrorMessages` options to turn off payload capture without building the payloads.
  (2026-12-07)

## 1.13.0

### Minor Changes

- [#5886](https://github.com/PostHog/posthog-js/pull/5886) [`3b6bd14`](https://github.com/PostHog/posthog-js/commit/3b6bd1492ffc7dc92f94ce34a5df9a68ed4ccf1e) Thanks [@gesh](https://github.com/gesh)! - Record a tool that asks the user for input as `$mcp_input_required`, with the question and the user's choice, instead of a second `$mcp_tool_call`
  (2026-12-04)

- [#5886](https://github.com/PostHog/posthog-js/pull/5886) [`3b6bd14`](https://github.com/PostHog/posthog-js/commit/3b6bd1492ffc7dc92f94ce34a5df9a68ed4ccf1e) Thanks [@gesh](https://github.com/gesh)! - Mask vendor keys, random keys, secrets in JSON text and secrets in object keys. A value that looks random, such as `Q3-Report_Final2026.pdf`, can be hidden too, and `beforeSend` cannot bring it back.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3b6bd14`](https://github.com/PostHog/posthog-js/commit/3b6bd1492ffc7dc92f94ce34a5df9a68ed4ccf1e)]:
  - @posthog/core@1.71.3

## 1.12.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - posthog-node@6.5.0

## 1.11.0

### Minor Changes

- [#6024](https://github.com/PostHog/posthog-js/pull/6024) [`cbfa2fb`](https://github.com/PostHog/posthog-js/commit/cbfa2fbe4a05e30de64bf882c35eb0d18c0ec440) Thanks [@marandaneto](https://github.com/marandaneto)! - feat: mirror `conversation_id` into `structuredContent` on per-request high-level `McpServer` instances, and declare `_mcp_instructions` on MCP SDK v2 output schemas. While you roll this out, a client that listed tools against a server on the previous version may reject results that now carry `_mcp_instructions` until it lists tools again.
  (2026-12-03)

## 1.10.0

### Minor Changes

- [#5843](https://github.com/PostHog/posthog-js/pull/5843) [`2bbb91b`](https://github.com/PostHog/posthog-js/commit/2bbb91bd3006d07348aad43ba235ce9cfc0857dc) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Add a `resultProperties` option: a callback that receives a context object with the tool name, result, and original request and returns custom properties (reserved `$mcp_*` keys are ignored) to merge into that `$mcp_tool_call` event before `beforeSend`, so hosts can record facts such as a status code or item count without keeping `$mcp_response`
  (2026-11-30)

## 1.9.0

### Minor Changes

- [#5942](https://github.com/PostHog/posthog-js/pull/5942) [`a94641d`](https://github.com/PostHog/posthog-js/commit/a94641d9d4df9bff6a274a7a67106c1f28ec7df1) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Tool calls from Claude, Cursor, and other `openai-mcp/` clients now take their session from the client's own conversation id in `params._meta`, so their calls stay grouped with conversation correlation turned off:
  - `com.anthropic/session` from Claude (`User-Agent` `Claude-User` or `claude-code/…`, or client name `Anthropic/ClaudeAI` or `claude-code`).
  - `gen_ai.conversation.id` from Cursor (`User-Agent` `Cursor/…`, or client name `Cursor` or `cursor-vscode`).
  - `openai/session` from any `openai-mcp/` `User-Agent`, not only ChatGPT's. A request with that `User-Agent` and client name `codex-mcp-client` now reads `openai/session` instead of `sessionId`.

  A call that carries one of these ids now gets no `conversation_id` block in its result, records `$mcp_session_source` as `client_metadata` with no `$mcp_conversation_id`, and leaves the id out of `$mcp_parameters`. Conversations in flight at upgrade start a new session. These clients still get a conversation handle on calls that carry no id. (2026-11-30)

- [#5895](https://github.com/PostHog/posthog-js/pull/5895) [`6f0a733`](https://github.com/PostHog/posthog-js/commit/6f0a733514454bf78db72a17af611e2df90251ac) Thanks [@lucasheriques](https://github.com/lucasheriques)! - `PostHogMCP`'s step path (`prepareToolCall`, `prepareToolResult`) now resolves sessions the way `instrument()` does, per the sdk-specs MCP analytics spec. Notable behavior change: a raw transport id passed to `prepareToolCall` now yields a hashed `$session_id`, so a session in flight at upgrade splits once, and calls stop matching `captureInitialize` and `captureToolsList` events that still send the raw id until you spread in `resolveSession`.
  - `prepareToolCall`'s `sessionId` is a transport session: a PostHog session token gives the session inside it, and any other id is hashed into a `ses_` id. Before, it was sent as given, so the same `Mcp-Session-Id` produced different `$session_id` values on the two paths.
  - New `connectionKey` option for one-client connections (stdio): the SDK keeps a session per key and rotates it on the first call 30 minutes or more after the previous one ended. Call `prepareToolResult` for failed calls too, since a call holds the session open until then.
  - New `resolveSession({ sessionId, connectionKey })` gives `captureInitialize`, `captureToolsList` and other out-of-call captures the tool calls' session. Those methods still send a `sessionId` as given, so if you passed the raw transport id to them, spread `resolveSession` in instead to keep one session per connection.
  - A minted conversation handle that never reaches the agent no longer sets the session.
  - `prepareToolCall` and `prepareToolResult` return `sessionSource`, and capture methods accept it as `$mcp_session_source`. A capture without a `sessionId` records `generated`. (2026-11-30)

### Patch Changes

- [#5894](https://github.com/PostHog/posthog-js/pull/5894) [`e43bf37`](https://github.com/PostHog/posthog-js/commit/e43bf3752ede21aa80761e946ab68584d76f98ea) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Session identity now follows the sdk-specs MCP analytics spec more closely:
  - A session from your `sessionId` option records `$mcp_session_source` as `host` (was `transport`).
  - On a one-client connection (stdio), the generated session rotates on the first tool call that arrives 30 minutes or more after the previous tool call ended. Listings and other requests no longer keep it alive or rotate it, and the most recent call, while it runs, holds it open. An earlier call that never settles does not.
  - While a call's session rests on a conversation handle minted for it, its custom events wait and go out with the call's final session and identity. Past 1,000 held events, the rest are now sent at once with the session the call has without its handle, instead of being dropped. (2026-11-30)

- Updated dependencies [[`d65dde7`](https://github.com/PostHog/posthog-js/commit/d65dde750ee315a1b36dcd954b8f82f4824e53c0)]:
  - @posthog/core@1.69.3
  - posthog-node@6.2.1

## 1.8.2

### Patch Changes

- [#5889](https://github.com/PostHog/posthog-js/pull/5889) [`c8f17c6`](https://github.com/PostHog/posthog-js/commit/c8f17c663aef32f1e7b15dd6e19a8f4c830631ee) Thanks [@lucasheriques](https://github.com/lucasheriques)! - `PostHogMCP.flush()` and `shutdown()` now wait for MCP captures still in the pipeline before flushing, within the shutdown deadline, instead of relying on the pipeline finishing first.
  (2026-11-26)

## 1.8.1

### Patch Changes

- [#5738](https://github.com/PostHog/posthog-js/pull/5738) [`12e1c48`](https://github.com/PostHog/posthog-js/commit/12e1c48966b3786d38090bce57e2d65a388ec6b5) Thanks [@lucasheriques](https://github.com/lucasheriques)! - A conversation handle the agent never received (the tool threw, or its result had no `content` to carry it) no longer sets `$session_id`: the call keeps the session it would have had without one, as the sdk-specs MCP analytics spec requires.
  (2026-11-25)

## 1.8.0

### Minor Changes

- [#5842](https://github.com/PostHog/posthog-js/pull/5842) [`8ec7e4a`](https://github.com/PostHog/posthog-js/commit/8ec7e4ad33b1e6abe31bfb406e1fd46a5397f014) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Add `analytics.flush()`, which waits until every event the server has captured so far, auto-captured ones included, is handed to `posthog-node`, then flushes the `posthog-node` queue. Await it before a per-request runtime (serverless or edge functions) freezes or exits, instead of waiting a macrotask before `posthog.shutdown()`
  (2026-11-25)

### Patch Changes

- Updated dependencies [[`02cd844`](https://github.com/PostHog/posthog-js/commit/02cd8447ca7c23f8536eacab2ad33150f139ad5b), [`771b556`](https://github.com/PostHog/posthog-js/commit/771b556c8e6c2fdf84c151db44bbf67b7184e6ec), [`06692d2`](https://github.com/PostHog/posthog-js/commit/06692d28a5c09687b04e5b5b6ad8bdd46f10dae2)]:
  - posthog-node@6.1.0

## 1.7.1

### Patch Changes

- [#5740](https://github.com/PostHog/posthog-js/pull/5740) [`11b76dc`](https://github.com/PostHog/posthog-js/commit/11b76dc7447eebeb16017d823c62dad8bfff6d9a) Thanks [@lucasheriques](https://github.com/lucasheriques)! - A stateless HTTP request that carries no session (no client conversation id, conversation handle, transport session or session token) now gets a fresh `$session_id` of its own, as the sdk-specs MCP analytics spec requires. Before, a shared HTTP instance with conversation anchoring off grouped every client's requests under the instance's id.

  A custom event from `analytics.capture()` now carries the session and identity of the request it was captured in (a tool call, a tool listing or a resource request), even when requests overlap. This uses `AsyncLocalStorage`. On a runtime without it, such as Cloudflare Workers without the `nodejs_compat` or `nodejs_als` flag, custom events are sent with a session of their own and no identity, and the SDK logs one warning. Before, they could take another caller's. (2026-11-25)

- [#5741](https://github.com/PostHog/posthog-js/pull/5741) [`8110b53`](https://github.com/PostHog/posthog-js/commit/8110b53d365e22f9b4bd1114421bffb7ee59076d) Thanks [@lucasheriques](https://github.com/lucasheriques)! - An HTTP request that carries no session no longer takes `$mcp_client_name`, `$mcp_client_version` or `$mcp_protocol_version` from an `initialize` handshake or another request's session token on the same instance. On a shared HTTP instance, those name whichever client came before, so such a request is now unidentified unless it identifies itself, as the sdk-specs MCP analytics spec requires.
  (2026-11-25)

## 1.7.0

### Minor Changes

- [#5577](https://github.com/PostHog/posthog-js/pull/5577) [`0358eb7`](https://github.com/PostHog/posthog-js/commit/0358eb7dc4c3f9c9b5a548f5c87dc6e0b154874b) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Group tool calls into sessions by the client's own conversation id in `_meta`: ChatGPT's `openai/session`, Codex's `sessionId`, and VS Code's `vscode.conversationId`, each read only from the client its `User-Agent` or client name identifies. The client's id wins over a conversation handle and a transport session. ChatGPT gets no `conversation_id` argument and no handle, so its tool schemas and results stay unchanged. Every event from `instrument()` now records which source grouped it as `$mcp_session_source`. `PostHogMCP.prepareToolList` and `prepareToolCall` take the request's `headers` (and `clientInfo`), and `captureToolCall` takes `requestMeta`.
  (2026-11-23)

## 1.6.1

### Patch Changes

- [#5836](https://github.com/PostHog/posthog-js/pull/5836) [`02d707e`](https://github.com/PostHog/posthog-js/commit/02d707e4898bcf5921ee8b353bd08c07b3ce58df) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - `PostHogMCP` adds the configured `serverBuild` to `captureAi()` and `captureAiImmediate()` events, as it already does for `capture()` and `captureImmediate()`. With `serverBuild` set, an event whose properties cannot be read is now dropped by the client, as without `serverBuild`, instead of throwing from any of the four methods.
  (2026-11-21)

## 1.6.0

### Minor Changes

- [#5779](https://github.com/PostHog/posthog-js/pull/5779) [`3069723`](https://github.com/PostHog/posthog-js/commit/306972322dd4cd416b16a8b734bee16e3af51a01) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Support FastMCP with `instrumentFastMCP(fastmcp, posthog, options)`. FastMCP builds a server per session (per request when stateless) behind a private factory, so this hooks the module's session class and instruments each one before it connects. FastMCP's HTTP layer drops request headers, so the adapter puts them back on `extra.requestInfo.headers` for `identify` and other callbacks.
  (2026-11-18)

## 1.5.0

### Minor Changes

- [#5778](https://github.com/PostHog/posthog-js/pull/5778) [`7d1b1a7`](https://github.com/PostHog/posthog-js/commit/7d1b1a719fc6606fc65105a600907ef28199a320) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Support Vercel's `mcp-handler`. Call `instrument(server, posthog)` inside the `createMcpHandler` callback, and wrap the exported route in the new `withMcpSessionHeader` to keep one `$session_id` and the client's name per conversation on the `2025-11-25` protocol. mcp-handler streams the `initialize` response, so the session token is minted at the fetch layer instead of inside the server.
  (2026-11-18)

## 1.4.0

### Minor Changes

- [#5781](https://github.com/PostHog/posthog-js/pull/5781) [`d07d87f`](https://github.com/PostHog/posthog-js/commit/d07d87f8b1376477b7c25187d19bec9841d9a6ad) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Classify client-caused failures as `$mcp_error_type: "validation"`. A tool call whose arguments failed the tool's input schema, a call to a disabled tool, a tool that rejected its arguments with JSON-RPC `-32602`, and a read of an unknown resource now carry `validation` instead of the thrown error's type, so dashboards can tell an agent's mistake from a server bug. Output-schema failures and malformed tool results, which also use `-32602`, keep the thrown type. Every failure still sends its `$exception`, as before.
  (2026-11-18)

## 1.3.0

### Minor Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Add `eventOptions` to set posthog-node per-event options on MCP events, per call or from an `instrument()` callback. `beforeSend` sees and can change them, and an explicit `process_person_profile` wins over the anonymous default.
  (2026-11-17)

### Patch Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Genkit spans and `@posthog/mcp` events with no user distinct id set the `process_person_profile: false` event option on posthog-node 6.x.x, so a registered or context `process_person_profile: true` option no longer creates a person for each trace or session. Genkit also counts an empty or whitespace-only distinct id as missing.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Export the table of per-event options and the event properties posthog-node 5.x.x reads instead, so posthog-node, `@posthog/ai` and `@posthog/mcp` share one copy.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Accepts posthog-node 6.x.x as a peer dependency.
  (2026-11-17)
- Updated dependencies [[`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff)]:
  - @posthog/core@1.69.0
  - posthog-node@6.0.0

## 1.2.3

### Patch Changes

- [#5739](https://github.com/PostHog/posthog-js/pull/5739) [`0a70d23`](https://github.com/PostHog/posthog-js/commit/0a70d23aee243459ae095c6e3ad8132431a1179c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - `instrumentMutator(posthog)(server)` now returns the server's own type instead of `unknown`, so no type argument or cast is needed. Explicit `instrumentMutator<McpServer>(posthog)` calls and typed `serverMutator` hooks keep working.
  (2026-11-16)

- [#5739](https://github.com/PostHog/posthog-js/pull/5739) [`0a70d23`](https://github.com/PostHog/posthog-js/commit/0a70d23aee243459ae095c6e3ad8132431a1179c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - `getMoreToolsResult()` and `sendFeedbackResult()` are now typed so they can be returned from an MCP SDK tool handler (v1 and v2 `CallToolResult`) without a cast.
  (2026-11-16)

## 1.2.2

### Patch Changes

- [#5732](https://github.com/PostHog/posthog-js/pull/5732) [`5e5cb86`](https://github.com/PostHog/posthog-js/commit/5e5cb861182edee8d101dda1794464fa0bd094dd) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Fix stateless servers on `@modelcontextprotocol/server` 2.0 to 2.2 that reuse one transport for every client: the session token minted at `initialize` now rides only that client's `initialize` response. Before, it stayed on the transport, so every later client's `initialize` failed with 400 "Server already initialized" and later responses handed the first client's token to other clients. Per-request and multi-pod stateless servers still get a stable session token.

  The token is no longer left on `transport.sessionId` after the response. Host code that read it there should read the `Mcp-Session-Id` header the client replays instead. (2026-11-13)

## 1.2.1

### Patch Changes

- [#5672](https://github.com/PostHog/posthog-js/pull/5672) [`22f3f71`](https://github.com/PostHog/posthog-js/commit/22f3f7136f9f8296a86de248ad285a77fccaeadc) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix(mcp): keep the thrown value on high-level `McpServer` tool calls, so `$mcp_error_type` and `$mcp_error_status` reflect what the tool threw. This covers MCP SDK v2, a thrown value that is not an `Error`, and servers built per request that share tool functions. For a thrown non-`Error`, `$mcp_error_message` and error grouping now describe the thrown value (for example `'UpstreamError' captured as exception with message: 'bad'`) instead of `[object Object]`. `$mcp_error_type` is now redacted like the message, including an `errorType` passed to `captureToolCall`. An error whose getters throw while it is captured is still recorded: a tool call falls back to the tool result, and other events record `Unknown error` instead of being dropped.
  (2026-11-12)
- Updated dependencies [[`22f3f71`](https://github.com/PostHog/posthog-js/commit/22f3f7136f9f8296a86de248ad285a77fccaeadc)]:
  - @posthog/core@1.67.2

## 1.2.0

### Minor Changes

- [#5671](https://github.com/PostHog/posthog-js/pull/5671) [`4a30932`](https://github.com/PostHog/posthog-js/commit/4a309320e3c2c1fb643bfe8070975c2068db3918) Thanks [@lucasheriques](https://github.com/lucasheriques)! - A failed tool call now sets `$mcp_error_status` to the HTTP status behind it, read from the thrown error or its `cause` chain (`status_code`, `statusCode` or `status`, on the error or its `response`, as a fetch `Response`, axios and got carry it). Failures from an upstream API now group by status in MCP Analytics instead of landing in "unknown".
  (2026-11-12)

### Patch Changes

- [#5682](https://github.com/PostHog/posthog-js/pull/5682) [`8f5e876`](https://github.com/PostHog/posthog-js/commit/8f5e87698d2591f846403790d09fca0f194945b6) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Ignore non-string `name`/`version` values returned by the `clientInfo` option instead of recording them as the MCP client.
  (2026-11-12)

## 1.1.1

### Patch Changes

- [#5654](https://github.com/PostHog/posthog-js/pull/5654) [`a7c8003`](https://github.com/PostHog/posthog-js/commit/a7c800393b8ac7c198676b8d57a2f587d9cc36a5) Thanks [@mkushner](https://github.com/mkushner)! - fix(mcp): keep `additionalProperties: false` on tool schemas when injecting `context`, `llm_model` and `conversation_id`. The injected keys are declared properties, so the schema stays valid and keeps the strictness the host advertised.
  (2026-11-11)

## 1.1.0

### Minor Changes

- [#5597](https://github.com/PostHog/posthog-js/pull/5597) [`4d0681f`](https://github.com/PostHog/posthog-js/commit/4d0681fc2843c1299bf3955884dbcb4944518f74) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat: add `sessionId` and `clientInfo` options so stateless per-request servers can supply the session id and client name for each request
  (2026-11-10)

### Patch Changes

- Updated dependencies [[`fb313fe`](https://github.com/PostHog/posthog-js/commit/fb313fe7f5259fc104cff213aa07c24d03fbfd23), [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082), [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082)]:
  - posthog-node@5.65.0
  - @posthog/core@1.66.0

## 1.0.1

### Patch Changes

- [#5607](https://github.com/PostHog/posthog-js/pull/5607) [`fac34e4`](https://github.com/PostHog/posthog-js/commit/fac34e4b57b8fd0bdc5acb11451891adbe53f36f) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Fix intent and payload capture bugs: a long digit run no longer drops `$mcp_intent` with a stack overflow (card redaction is otherwise unchanged), captured tool arguments are limited before they are sanitized and credential-named arguments are not walked, and `$mcp_feedback_<name>` object extras redact identifiers in keys and numbers. A parsed `__proto__` argument is still dropped, as before.
  (2026-11-09)
- Updated dependencies [[`fac34e4`](https://github.com/PostHog/posthog-js/commit/fac34e4b57b8fd0bdc5acb11451891adbe53f36f), [`bfbaff7`](https://github.com/PostHog/posthog-js/commit/bfbaff7e597428cdd6f683c78e60e651f6d2c590)]:
  - @posthog/core@1.65.0
  - posthog-node@5.64.0

## 1.0.0

### Major Changes

- [#5584](https://github.com/PostHog/posthog-js/pull/5584) [`650e968`](https://github.com/PostHog/posthog-js/commit/650e968dbc6d7f62af3eaa17299d0e0d1096799a) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Release 1.0.0. The API and the `$mcp_*` events are now stable: a minor or patch release no longer renames or removes an event or property, changes its type, or changes which requests send an event, so your saved insights keep working across upgrades. New events and properties can still arrive in minor releases. Upgrading from 0.x needs no code change.
  (2026-11-06)

## 0.26.0

### Minor Changes

- [#5583](https://github.com/PostHog/posthog-js/pull/5583) [`2a08e91`](https://github.com/PostHog/posthog-js/commit/2a08e91a69b0c1d9e24ccf177505e63f94f139d3) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Aligned with the MCP analytics spec: a call to a tool the server never registered now emits `$mcp_unknown_tool` instead of a failed `$mcp_tool_call`, `llm_model` is advertised as optional, the `get_more_tools` and `send_feedback` annotations now declare that they record data, and the injected `context` argument has a shorter description. A server whose own dispatcher bypasses the MCP SDK's tool registry (such as `@rekog/mcp-nest`) keeps recording calls to unknown names as failed tool calls, since the SDK cannot tell whether such a tool exists. On a low-level server, `resolveOriginalTool` returning `undefined` now marks a failing call as an unknown tool, so return a tool for every name your server serves. Strings cut to a property limit (such as 256 characters for names and 2,048 for intent and error text) now stop exactly at the limit, `...` included, instead of 3 characters past it. `PostHogMCP` capture methods called without a `sessionId` now send a fresh `$session_id` per call, and anonymous calls use it as their distinct id instead of the shared `"anonymous"`. This changes your published tool definitions; if your server is listed in the ChatGPT or Claude directories, those platforms may re-review the updated tools.
  (2026-11-06)

## 0.25.2

### Patch Changes

- [#5545](https://github.com/PostHog/posthog-js/pull/5545) [`28fe8c0`](https://github.com/PostHog/posthog-js/commit/28fe8c0aa0577db27affcc7445ab72d2a1f6ebb2) Thanks [@onmax](https://github.com/onmax)! - Parse Node stack frames for functions named `async` without a leading parenthesis in the filename.
  (2026-11-06)
- Updated dependencies [[`28fe8c0`](https://github.com/PostHog/posthog-js/commit/28fe8c0aa0577db27affcc7445ab72d2a1f6ebb2)]:
  - @posthog/core@1.64.1
  - posthog-node@5.63.1

## 0.25.1

### Patch Changes

- [#5573](https://github.com/PostHog/posthog-js/pull/5573) [`88dbf08`](https://github.com/PostHog/posthog-js/commit/88dbf08e319a60ec1f5c4eeaca25a55a3fa54fe6) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Reworded the descriptions of the injected `conversation_id` and `llm_model` arguments and the `get_more_tools` and `send_feedback` virtual tools so they describe the field instead of instructing the model. This changes your published tool definitions; if your server is listed in the ChatGPT or Claude directories, those platforms may re-review the updated tools.
  (2026-11-05)

## 0.25.0

### Minor Changes

- [#5404](https://github.com/PostHog/posthog-js/pull/5404) [`68336df`](https://github.com/PostHog/posthog-js/commit/68336dfb097a78e08041c77f72bbcc59b6958e04) Thanks [@gesh](https://github.com/gesh)! - Add a `sendToolsListEvent` option. It is on by default. Set it to `false` to stop sending `$mcp_tools_list`.
  (2026-10-28)

## 0.24.0

### Minor Changes

- [#5401](https://github.com/PostHog/posthog-js/pull/5401) [`8faad6a`](https://github.com/PostHog/posthog-js/commit/8faad6aa2508b38959cbd27196aa805bf6fa5ab7) Thanks [@gesh](https://github.com/gesh)! - Add a `sendInitializeEvent` option. It is on by default. Set it to `false` to stop sending `$mcp_initialize`.
  (2026-10-28)

## 0.23.0

### Minor Changes

- [#5306](https://github.com/PostHog/posthog-js/pull/5306) [`19b9b54`](https://github.com/PostHog/posthog-js/commit/19b9b54e10c9944f6288d2c29487e99b596e6c83) Thanks [@gesh](https://github.com/gesh)! - Stop sending standalone `$identify` events, so insights, funnels, or cohorts built on MCP `$identify` stop receiving new data. The `identify` callback still sets `distinct_id`, `$set` and `$groups` on every event.
  (2026-10-19)

## 0.22.3

### Patch Changes

- [#5224](https://github.com/PostHog/posthog-js/pull/5224) [`ec9080a`](https://github.com/PostHog/posthog-js/commit/ec9080aad4dc6cccfe2d77f0a00420f442a90e48) Thanks [@gesh](https://github.com/gesh)! - Set `$mcp_interface` to `mcp` on events from MCP servers.
  (2026-10-09)

## 0.22.2

### Patch Changes

- [#5162](https://github.com/PostHog/posthog-js/pull/5162) [`3132998`](https://github.com/PostHog/posthog-js/commit/31329989b12896eed051af91f7269c0db28f775c) Thanks [@pauldambra](https://github.com/pauldambra)! - Sanitize each tool response once instead of twice, and replace image, audio and binary blocks before the scan, so tool calls with large results cost less CPU. Redact PostHog tokens that URL field decoding exposes.
  (2026-10-07)
- Updated dependencies [[`3132998`](https://github.com/PostHog/posthog-js/commit/31329989b12896eed051af91f7269c0db28f775c)]:
  - @posthog/core@1.57.2

## 0.22.1

### Patch Changes

- [#5191](https://github.com/PostHog/posthog-js/pull/5191) [`6cd5496`](https://github.com/PostHog/posthog-js/commit/6cd54960354ec66c2dd7932fadac9c9cf308d938) Thanks [@gesh](https://github.com/gesh)! - Capture WebMCP tool intent and model metadata by default.
  (2026-10-06)
- Updated dependencies [[`6cd5496`](https://github.com/PostHog/posthog-js/commit/6cd54960354ec66c2dd7932fadac9c9cf308d938)]:
  - @posthog/core@1.57.0

## 0.22.0

### Minor Changes

- [#5165](https://github.com/PostHog/posthog-js/pull/5165) [`3394548`](https://github.com/PostHog/posthog-js/commit/339454849c6efa3a309f1d4905e1016abb5e4863) Thanks [@OrbitingBucket](https://github.com/OrbitingBucket)! - Strip SDK-owned analytics arguments on fresh low-level server instances through `resolveOriginalTool`.
  (2026-10-05)

## 0.21.4

### Patch Changes

- [#5161](https://github.com/PostHog/posthog-js/pull/5161) [`9e42cc2`](https://github.com/PostHog/posthog-js/commit/9e42cc202c3d7c68641dd77b3131f2076b40e004) Thanks [@pauldambra](https://github.com/pauldambra)! - Make oversized events cheaper to truncate. The depth reduction now starts at the first depth that removes anything, so shallow payloads such as rows of data no longer normalize and measure the whole event again for each depth that changes nothing.
  (2026-10-02)

## 0.21.3

### Patch Changes

- [#5186](https://github.com/PostHog/posthog-js/pull/5186) [`80b9e5f`](https://github.com/PostHog/posthog-js/commit/80b9e5f6520f5261c706176039da8879da50fc58) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Sanitize only the part of a long string that the captured event can keep, so a tool call returning megabytes of HTML or text no longer blocks the event loop while it is scanned. A 10 MB HTML response now costs about 5 ms to capture instead of 2.7 s. The captured event does not change.
  (2026-10-02)

## 0.21.2

### Patch Changes

- [#5160](https://github.com/PostHog/posthog-js/pull/5160) [`1ed05cf`](https://github.com/PostHog/posthog-js/commit/1ed05cf253612aa8c45bc17723f364ff778c405c) Thanks [@pauldambra](https://github.com/pauldambra)! - Stop copying the full tool list into `$mcp_response` on `$mcp_tools_list` events, so instrumented servers answer `tools/list` faster.
  (2026-09-30)
- Updated dependencies [[`2d2560a`](https://github.com/PostHog/posthog-js/commit/2d2560abd173fda85888ddcdd5889a612f2cef8c)]:
  - posthog-node@5.55.0

## 0.21.1

### Patch Changes

- [#5157](https://github.com/PostHog/posthog-js/pull/5157) [`e2a3e3d`](https://github.com/PostHog/posthog-js/commit/e2a3e3d90c4d50e5333c1d0b9ea0f15745e6b247) Thanks [@gesh](https://github.com/gesh)! - Add the configured server build to custom events captured through `PostHogMCP`.
  (2026-09-30)

## 0.21.0

### Minor Changes

- [#5136](https://github.com/PostHog/posthog-js/pull/5136) [`be66818`](https://github.com/PostHog/posthog-js/commit/be66818539cc1bd16cbd969f3b3e8072026206ed) Thanks [@gesh](https://github.com/gesh)! - Add optional MCP server build metadata
  (2026-09-28)

## 0.20.0

### Minor Changes

- [#5130](https://github.com/PostHog/posthog-js/pull/5130) [`4d58499`](https://github.com/PostHog/posthog-js/commit/4d584990e5d9e331193e07c4ccda1592d414abb1) Thanks [@gesh](https://github.com/gesh)! - Record declared input aliases in automatic MCP instrumentation.
  (2026-09-28)

## 0.19.0

### Minor Changes

- [#5117](https://github.com/PostHog/posthog-js/pull/5117) [`51699b4`](https://github.com/PostHog/posthog-js/commit/51699b4b575505a1378fc6766767b9ef636063c2) Thanks [@pauldambra](https://github.com/pauldambra)! - Record which declared parameter aliases a tool call relied on as `$mcp_input_aliases_used`, from a server-owned `inputAliases` map.
  (2026-09-28)

- [#5048](https://github.com/PostHog/posthog-js/pull/5048) [`466da07`](https://github.com/PostHog/posthog-js/commit/466da07b12730515be7f933d3f7367a29e422898) Thanks [@pauldambra](https://github.com/pauldambra)! - Record safe tool input field names for automatic and custom MCP servers. Unknown names are `[redacted]` by default; `shouldRecordInputKey` replaces that rule.
  (2026-09-28)

## 0.18.1

### Patch Changes

- [#5112](https://github.com/PostHog/posthog-js/pull/5112) [`74295fd`](https://github.com/PostHog/posthog-js/commit/74295fd632aa3eeab67f243938b7a1633e6ecd68) Thanks [@gesh](https://github.com/gesh)! - Keep MCP conversation sessions consistent across user messages.
  (2026-09-25)

## 0.18.0

### Minor Changes

- [#5074](https://github.com/PostHog/posthog-js/pull/5074) [`7133bdb`](https://github.com/PostHog/posthog-js/commit/7133bdb7e5eb4a15f834f6f4d634cfab2de64ee2) Thanks [@gesh](https://github.com/gesh)! - Add conversation and session correlation helpers for custom MCP dispatchers.
  (2026-09-23)

## 0.17.0

### Minor Changes

- [#4924](https://github.com/PostHog/posthog-js/pull/4924) [`be40430`](https://github.com/PostHog/posthog-js/commit/be40430a467d41a807a09aa03f02d192b6b04d24) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Enable model capture and conversation correlation by default. Advertised tool schemas gain an `llm_model` argument (never enforced at dispatch) and eligible tool results gain a conversation handle; `instrument(server, posthog, { captureModel: false, enableConversationId: false })` restores the previous shape. Fresh low-level instances now read both arguments under the ADR-0011 rule instead of staying silent.
  (2026-09-17)

## 0.16.4

### Patch Changes

- [#5009](https://github.com/PostHog/posthog-js/pull/5009) [`b4f58eb`](https://github.com/PostHog/posthog-js/commit/b4f58eb0ddec084f4011f080cb7fdc0461ed7ad6) Thanks [@gesh](https://github.com/gesh)! - Use conversation IDs for `get_more_tools` and `send_feedback` calls handled by fresh server instances.
  (2026-09-17)

## 0.16.3

### Patch Changes

- [#4967](https://github.com/PostHog/posthog-js/pull/4967) [`916e163`](https://github.com/PostHog/posthog-js/commit/916e16394de38e01789309ea314f23e6ad436c46) Thanks [@gesh](https://github.com/gesh)! - Inject the get_more_tools tool only on the first tools/list page, so a paginated catalogue's concatenated listing carries it once instead of once per page. A real first-page tool with the same name still wins (warning logged); a real tool on a later page is shadowed, with a warning when a client fetches that page — rename the SDK's tool with the `missingCapabilityToolName` option if your catalogue uses the name.
  (2026-09-16)

## 0.16.2

### Patch Changes

- [#4953](https://github.com/PostHog/posthog-js/pull/4953) [`2a6ddb9`](https://github.com/PostHog/posthog-js/commit/2a6ddb90b400df06a082bae32519ca08273d3926) Thanks [@gesh](https://github.com/gesh)! - Inject the send_feedback tool only on the first tools/list page (the request with no cursor), so a paginated catalogue's concatenated listing carries it once instead of once per page. A real first-page tool with the same name still wins: the SDK warns, skips injection, and forwards its calls. A real tool that only appears on a later page is not detected — the SDK logs a warning when a client fetches that page; rename the SDK's tool with `collectFeedback: { toolName }` if your catalogue uses the name.
  (2026-09-15)

## 0.16.1

### Patch Changes

- [#4915](https://github.com/PostHog/posthog-js/pull/4915) [`a5c1182`](https://github.com/PostHog/posthog-js/commit/a5c1182647cd82890d3b66dca1eeb27b8e4c0b91) Thanks [@gesh](https://github.com/gesh)! - Harden feedback validation, error handling, and tool-name collision routing.
  (2026-09-14)

## 0.16.0

### Minor Changes

- [#4870](https://github.com/PostHog/posthog-js/pull/4870) [`cc6373b`](https://github.com/PostHog/posthog-js/commit/cc6373bf42ba1cd777c6f7ecb5596e18d8df1cd5) Thanks [@gesh](https://github.com/gesh)! - Add the `send_feedback` virtual tool (new `collectFeedback` option): an honest, general agent-feedback channel with missing capabilities as the priority category. Every call emits a new `$mcp_feedback` event with `$mcp_feedback_type` and the other `$mcp_feedback_*` properties. Hosts can rename the tool, replace its description, declare `extraProperties` (captured as `$mcp_feedback_<key>`), and route reports to a real backend via `onFeedback` (`instrument()` path) or `prepareToolCall().feedbackReport` + `captureFeedback()` + `sendFeedbackResult()` (custom-dispatcher path). `reportMissing` / `get_more_tools` / `$mcp_missing_capability` are unchanged; new integrations should enable only `collectFeedback`.
  (2026-09-11)

## 0.15.0

### Minor Changes

- [#4830](https://github.com/PostHog/posthog-js/pull/4830) [`39420d8`](https://github.com/PostHog/posthog-js/commit/39420d893556a64c2514b523dddf00b8044856a4) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Capture resource discovery and reads from instrumented MCP servers. URL credential redaction (userinfo, credential-named query and fragment parameters) now applies to every captured string, including existing `$mcp_tool_call` parameters, responses, and error messages, so URLs already flowing through tool-call data will show `%5Bredacted%5D` values after upgrading.
  (2026-09-10)

## 0.14.1

### Patch Changes

- [#4798](https://github.com/PostHog/posthog-js/pull/4798) [`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd) Thanks [@posthog](https://github.com/apps/posthog)! - fix(error-tracking): collapse repeated frame cycles in parsed stack traces to reduce grouping differences caused by recursion depth, while preserving distinct throw locations
  (2026-09-09)
- Updated dependencies [[`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd)]:
  - @posthog/core@1.51.1
  - posthog-node@5.51.8

## 0.14.0

### Minor Changes

- [#4829](https://github.com/PostHog/posthog-js/pull/4829) [`6724f10`](https://github.com/PostHog/posthog-js/commit/6724f10bef008642d1ccbd6c38d393dc39e7008c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Capture model identity from recognized client metadata before falling back to the injected `llm_model` argument.
  (2026-09-08)

## 0.13.1

### Patch Changes

- [#4783](https://github.com/PostHog/posthog-js/pull/4783) [`6e9f931`](https://github.com/PostHog/posthog-js/commit/6e9f93123007a549142dac183f55ab648140005f) Thanks [@gesh](https://github.com/gesh)! - Reduce personal data in `$mcp_intent`, which is agent-narrated free text and could previously carry personal data a model read aloud.
  - Automatically redact structured personal identifiers — email addresses, phone numbers, IPv4/IPv6 addresses, Luhn-valid card numbers, and US SSNs — from `$mcp_intent` before it is captured. Redaction is always on, scoped to the intent only (structured tool `arguments` and results are untouched, since the same shapes are often legitimate data there), and best-effort for those well-defined shapes rather than free-form names or addresses. Identifiers grouped with Unicode spaces, dots, or slashes (as produced by copy-paste) and SSNs with space/dot separators are recognized. The email pattern uses bounded quantifiers so a pathological intent cannot cause quadratic-time backtracking.
  - Strengthen the default injected `context` prompt so agents are less likely to write personal data in the first place: the privacy rule is now explicit and lists the identifiers to avoid, and it tells the agent to refer to people and accounts by role ('a user', 'the customer') rather than by identity.

  `context: false` and `beforeSend` remain the ways to drop the field entirely. (2026-09-07)

- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829)]:
  - posthog-node@5.51.7
  - @posthog/core@1.50.6

## 0.13.0

### Minor Changes

- [#4735](https://github.com/PostHog/posthog-js/pull/4735) [`cbadf11`](https://github.com/PostHog/posthog-js/commit/cbadf116d776c6184d37752b7d39fb35215f989f) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add self-reported model capture to the `PostHogMCP` custom-dispatcher path. The preparation helpers preserve application-owned fields and work across stateless server replicas when given the original tool descriptor. Tool calls and missing-capability reports can record the model properties.
  (2026-09-03)

### Patch Changes

- Updated dependencies [[`dbbb58e`](https://github.com/PostHog/posthog-js/commit/dbbb58e286db3762673f71995a8aeea89aa44123)]:
  - @posthog/core@1.50.3

## 0.12.0

### Minor Changes

- [#4633](https://github.com/PostHog/posthog-js/pull/4633) [`5a652e9`](https://github.com/PostHog/posthog-js/commit/5a652e9f93d1c126e54397863c55e8a067377d29) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Add opt-in `captureModel` option: injects a required `llm_model` parameter into every tool — including the `get_more_tools` virtual tool — so the calling agent self-reports the model it runs as, captured as `$mcp_llm_model` with `$mcp_llm_model_source = "self_reported"`. Stripping the argument before the handler runs and capturing the property both require confirmed SDK ownership of the parameter: a customer-declared `llm_model` is never stolen or captured, and a low-level `Server` that builds a fresh instance per request records nothing (see the README). An honest `"unknown"` from the agent is dropped rather than recorded.
  (2026-08-27)

### Patch Changes

- Updated dependencies [[`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7), [`dfc3b59`](https://github.com/PostHog/posthog-js/commit/dfc3b59af4edf2b661626041134c79700c514853)]:
  - @posthog/core@1.49.1
  - posthog-node@5.51.4

## 0.11.7

### Patch Changes

- [#4542](https://github.com/PostHog/posthog-js/pull/4542) [`0fe77e8`](https://github.com/PostHog/posthog-js/commit/0fe77e84a61f5cf532e69f5388b034fe7af5b343) Thanks [@gesh](https://github.com/gesh)! - Return conversation IDs as data-only tool output to avoid prompt-injection warnings from clients with stale schemas.
  (2026-08-18)

## 0.11.6

### Patch Changes

- [#4515](https://github.com/PostHog/posthog-js/pull/4515) [`5698fd5`](https://github.com/PostHog/posthog-js/commit/5698fd503ad84a13ec9ff6ffb3e88a986ec79968) Thanks [@gesh](https://github.com/gesh)! - Attribute `$mcp_tool_call` and `$mcp_initialize` to the client that made the request. Both stamped client identity after awaiting the `identify` callback, so a handshake arriving on the same server instance meanwhile could rename the event; `$mcp_initialize` additionally read the previously handshaked client rather than the one in its own request body.
  (2026-08-13)

## 0.11.5

### Patch Changes

- [#4504](https://github.com/PostHog/posthog-js/pull/4504) [`48b1a0c`](https://github.com/PostHog/posthog-js/commit/48b1a0ce7f914a8dc15dc2c58fe6802954a917bb) Thanks [@gesh](https://github.com/gesh)! - Resolve `identify` on `tools/list`, so listings attribute to a person instead of falling back to the session id.
  (2026-08-13)

- [#4502](https://github.com/PostHog/posthog-js/pull/4502) [`bc2ec32`](https://github.com/PostHog/posthog-js/commit/bc2ec32d921d7cb49301290b32e814476ee1b9ac) Thanks [@gesh](https://github.com/gesh)! - Capture `$mcp_intent` on servers that build a fresh instance per request, where the `context` argument was previously discarded.

  The SDK records the agent's answer to its injected `context` parameter only when it can confirm the parameter is one it injected — a fact learned while serving `tools/list` and cached on the server instance. Where the next request builds a new instance, that instance never served a listing, so the intent of every call was thrown away. The trigger is instance lifetime, not statelessness: a server that is stateless at the transport but keeps one long-lived server object was never affected, and a per-request instance on MCP SDK v1 was affected just as much as on v2.

  Reading the argument and removing it are now separate decisions. Stripping still requires positive ownership and fails closed, because deleting an argument the application declared costs the customer their tool call. Reading costs at worst a mislabelled property, so it now happens whenever ownership cannot be resolved.

  The trade-off: on such a server, a `context` parameter the application declared itself is recorded as `$mcp_intent`. Set `context: false` to disable injection and capture together, or drop the property in `beforeSend`. (2026-08-13)

- [#4514](https://github.com/PostHog/posthog-js/pull/4514) [`245afe6`](https://github.com/PostHog/posthog-js/commit/245afe627d67ba9b00e35132c72e1686d491b9df) Thanks [@gesh](https://github.com/gesh)! - Preserve the `tools/list` response envelope, so instrumenting a paginated tool catalogue no longer hides its later pages.

  The listing wrapper rebuilt the response as `{ tools }`, discarding every other field the application's handler had set — on both SDK majors. Most visibly `nextCursor`: a client stops enumerating when the cursor is absent, so tools on later pages became undiscoverable the moment `instrument()` was applied, with no error on either side. The wrapper now spreads the response and replaces only `tools`, which also preserves the 2026-07-28 caching directives `ttlMs` / `cacheScope` and result `_meta`. `$mcp_tools_list` captures the response as sent, envelope included. (2026-08-13)

- Updated dependencies [[`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f)]:
  - @posthog/core@1.48.0
  - posthog-node@5.49.0

## 0.11.4

### Patch Changes

- [#4482](https://github.com/PostHog/posthog-js/pull/4482) [`9dd5e6c`](https://github.com/PostHog/posthog-js/commit/9dd5e6c7acb07a7282904e9eeabd7a612b9021f5) Thanks [@gesh](https://github.com/gesh)! - Keep the conversation-id prompt-back out of `$mcp_error_message`.

  With `enableConversationId` on, a `[SERVER]: Reuse conversation_id=…` block is appended to a tool result so the agent echoes the handle back on later calls. The captured error was read from that already-appended result, so a failed call reported `"intentional failure [SERVER]: Reuse conversation_id=019f…"` — a fresh uuid inside the error message on every call, which splits one recurring failure into a new error group each time it happens.

  The error is now read from the result as the tool produced it, before the handle is written in. It bites hardest on MCP SDK v2, where a thrown error is flattened into an `isError` result before the SDK hands it to us, so that result is the only description of the failure available. The agent still receives the prompt-back on failed calls — that is when it matters most, since otherwise the retry starts a new conversation and the failure and its fix land in different sessions. (2026-08-10)

- [#4466](https://github.com/PostHog/posthog-js/pull/4466) [`fe3ea18`](https://github.com/PostHog/posthog-js/commit/fe3ea183c3871a297a1701f6a69bb4d246efbe4a) Thanks [@gesh](https://github.com/gesh)! - Gate `Mcp-Session-Id` minting on the protocol revision the request declares.

  The 2026-07-28 revision removed protocol-level sessions: a server must not mint or echo `Mcp-Session-Id` under it. Until now that held only by accident — the mint hangs off the `initialize` handler and 2026-07-28 has no handshake — so compliance depended on an SDK routing detail rather than on anything the SDK checks.

  The era is now resolved per request, from the version an `initialize` body declares or, failing that, from the same fallback chain that resolves client identity. Nothing branches on which SDK major is installed: one v2 server serves both revisions, request by request. An unknown version counts as legacy, so a v1 client that declares nothing keeps the session header it has always had. (2026-08-10)

## 0.11.3

### Patch Changes

- [#4465](https://github.com/PostHog/posthog-js/pull/4465) [`9ffdb00`](https://github.com/PostHog/posthog-js/commit/9ffdb00c9abe7f5c52da44b3342b74fe5dc2f361) Thanks [@gesh](https://github.com/gesh)! - Record the protocol version for 2025-11-25 traffic served by a per-request server.

  That revision carries the negotiated version at the `initialize` handshake, so an MCP SDK v2 server built per HTTP request has no way to know it: the instance handling a later `tools/call` never saw the handshake, and a legacy-era request carries no `_meta` envelope for the identity chain to read. Those events went out with no `$mcp_protocol_version`.

  The chain gains the one carrier that era does have — the `MCP-Protocol-Version` request header, which 2025-11-25 requires a client to send on every request after `initialize`. It is read after the protocol-level envelope and `params._meta` and before the server's own accessors, so a modern-era request still prefers the value the protocol gives it, and no era is branched on. (2026-08-10)

## 0.11.2

### Patch Changes

- [#4463](https://github.com/PostHog/posthog-js/pull/4463) [`b8e5d06`](https://github.com/PostHog/posthog-js/commit/b8e5d0602fb2bc52e91d86d1347973fa2fcb213a) Thanks [@gesh](https://github.com/gesh)! - Resolve client name, version and protocol version through a fallback chain, so events from an MCP SDK v2 server carry them.

  MCP SDK v2 lifts the reserved `io.modelcontextprotocol/*` keys — `clientInfo`, `protocolVersion`, `clientCapabilities` — out of `params._meta` while parsing a request, and puts them on the request envelope. We only read `params._meta`, which is empty by the time a handler runs, so `$mcp_client_name`, `$mcp_client_version` and `$mcp_protocol_version` went missing on exactly the modern-era traffic that carries them per request rather than at `initialize`.

  Identity is now resolved field by field through three sources in order: the v2 request envelope, then `params._meta`, then the server's own `getClientVersion()` and (v2-only) `getNegotiatedProtocolVersion()`. A chain rather than a branch, because the same v2 server serves 2025-era requests routinely — era is a per-request property, never a module constant — and because a field one source cannot answer may still be known to the next. (2026-08-10)

- [#4464](https://github.com/PostHog/posthog-js/pull/4464) [`8b5165e`](https://github.com/PostHog/posthog-js/commit/8b5165e0c6a40e97597b9890d197fabc2cb4e5d5) Thanks [@gesh](https://github.com/gesh)! - Install and type-check cleanly on a project that has only MCP SDK v2.

  `@modelcontextprotocol/sdk` (v1) was a required peer, so installing `@posthog/mcp` into a project built on `@modelcontextprotocol/server` (v2) pulled the entire v1 SDK in as an auto-installed peer — 87 packages where 1 was wanted — and tooling that walks the dependency tree reported it as missing when it was absent. Both majors are now declared and both are optional, which is what the code has always assumed: no `@modelcontextprotocol/*` package is imported at runtime, and server shapes are detected structurally.

  Making the peer optional exposed a second half of the same problem. The published type declarations still imported `CallToolResult` and `ListToolsResult` from `@modelcontextprotocol/sdk/types.js`, so a consumer without the v1 SDK hit `TS2307` on an install that otherwise worked — fine at runtime, broken under `tsc` without `skipLibCheck`. Those MCP wire shapes are now declared structurally in `types.ts` too.

  The shapes we read are open-ended, so a value typed by either SDK assigns to them. What the package hands back is typed precisely and stays assignable to the SDK's own `CallToolResult`, so `getMoreToolsResult()` can still be returned straight from a tool callback. (2026-08-10)

## 0.11.1

### Patch Changes

- [#4462](https://github.com/PostHog/posthog-js/pull/4462) [`2fc1211`](https://github.com/PostHog/posthog-js/commit/2fc12118f173d673937feb714bf94aa4df1c0826) Thanks [@gesh](https://github.com/gesh)! - Instrument high-level `McpServer` instances from MCP TypeScript SDK v2, and read request headers from either SDK major.

  The compatibility gate required `typeof server.tool === 'function'`. SDK v2 dropped the deprecated `tool()` in favour of `registerTool()`, so every v2 high-level server failed the check — and since `instrument()` catches compatibility failures and returns a working-looking handle, it failed silently: no throw, no warning at the call site, and no `$mcp_*` events at all. The gate now accepts either registration method, and every shape question it asks is answered by a structural probe in the new `detect.ts` rather than by a version or protocol constant.

  Opening the gate is also what first sends v2-shaped request context to header reads, so both halves ship together. The SDK's own reads go through a new `getRequestHeaders(extra)`, which takes headers from v2's `ctx.http.req` (a WHATWG `Request`, whose headers only answer to `.get()`) as well as v1's `extra.requestInfo.headers`, and returns a plain lowercase-keyed object either way. It is duck-typed on `.entries` rather than `instanceof Headers`, so a `Headers` from another realm — workerd and other edge runtimes — is read correctly.

  `getRequestHeaders` is exported, because `identify`, `intentFallback`, `eventProperties` and `beforeSend` still receive the SDK's `extra` unchanged — we deliberately do not synthesise a v1 `requestInfo` on v2, as a partially faked shape is worse than an absent one. Hosts reading headers in a callback migrate in one line:

  ````ts
  import { getRequestHeaders } from '@posthog/mcp'

  identify: async (request, extra) => {
    const auth = getRequestHeaders(extra)?.['authorization']
    // ...
  }
  ``` (2026-08-10)
  ````

## 0.11.0

### Minor Changes

- [#4419](https://github.com/PostHog/posthog-js/pull/4419) [`e3be62f`](https://github.com/PostHog/posthog-js/commit/e3be62f3bb36fed0b9301b454370d91122f4a057) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Capture the calling client's User-Agent and vendor client header on every auto-captured MCP event, as `$mcp_client_user_agent` and `$mcp_vendor_client`.

  MCP's own `clientInfo` can't tell a vendor's products apart — Anthropic reports `clientInfo.name = "claude-code"` from the CLI, the Agent SDK, the VS Code extension and the desktop app alike, so `$mcp_client_name` collapses them into one bucket. The surface is only visible in the User-Agent parenthetical (`claude-code/2.1.0 (cli)` vs `(sdk-ts)` vs `(claude-vscode)`), so capturing it is what lets you see which of your integrations traffic actually comes from.

  Automatic on HTTP transports (`instrument()` reads the headers per request); stdio and in-memory servers, which have no headers, are unchanged. On the `PostHogMCP` custom-dispatcher path, pass `clientUserAgent` / `vendorClient` on your capture calls. Both values are recorded raw — PostHog resolves them to friendly product labels at query time, so labels keep improving without an SDK upgrade. (2026-08-07)

## 0.10.9

### Patch Changes

- [#4461](https://github.com/PostHog/posthog-js/pull/4461) [`f457521`](https://github.com/PostHog/posthog-js/commit/f4575212113fb48f73a23695fa883aa6e06e8447) Thanks [@gesh](https://github.com/gesh)! - Wrap request handlers registered with a method string, and stop breaking three-argument registrations. MCP TypeScript SDK v2 calls `setRequestHandler('tools/call', handler)` where v1 passed a Zod schema, so `instrument()` could not name those registrations and left them unwrapped — a handler bound after `instrument()` silently replaced the analytics wrapper, and no `$mcp_tool_call` or `$mcp_tools_list` was captured. Frameworks that attach handlers post-construction, such as `@rekog/mcp-nest`, do exactly this on every request.

  The patched `setRequestHandler` now also forwards every argument it is given. v2's three-argument form for custom methods — `setRequestHandler(method, { params, result }, handler)` — previously lost its handler and threw `setRequestHandler: handler is required`, taking down the host server rather than just instrumentation. (2026-08-07)

- [#4450](https://github.com/PostHog/posthog-js/pull/4450) [`69e47bd`](https://github.com/PostHog/posthog-js/commit/69e47bd1b1f276258a25958f2608d0e8a2f88f5c) Thanks [@gesh](https://github.com/gesh)! - Register the synthetic `tools/call` fallback by writing into the server's handler map instead of calling `setRequestHandler`. Instrumenting a low-level `Server` that never declared a `tools` capability no longer fails with `Server does not support tools` and leaves instrumentation half-applied — it now instruments cleanly, and answers a call for a tool no dispatcher claims with `Unknown tool: <name>`. This also removes the last runtime `@modelcontextprotocol/sdk` import from the published bundle; the SDK is now referenced only as a type.
  (2026-08-07)

## 0.10.8

### Patch Changes

- [#4433](https://github.com/PostHog/posthog-js/pull/4433) [`c514a34`](https://github.com/PostHog/posthog-js/commit/c514a34e82c5ccd3995b64d6cf1f8b878413f52c) Thanks [@gesh](https://github.com/gesh)! - Deliver the `conversation_id` session handle on errored tool results, and inject it into
  the virtual `get_more_tools` tool. A first call that fails no longer sends the agent's
  retry into a different conversation, and a reported capability gap now groups with the
  work that hit it. (2026-08-06)

- [#4428](https://github.com/PostHog/posthog-js/pull/4428) [`7322893`](https://github.com/PostHog/posthog-js/commit/732289369cdfeee30b0c6dcbed9957b60e8c630f) Thanks [@gesh](https://github.com/gesh)! - Use an agent-supplied `conversation_id` as the session anchor, so tool calls in one
  conversation share a `$session_id` across reconnects, restarts, and per-request server
  instances. Only a handle the SDK could have minted is accepted; a value the agent invented
  is replaced with a fresh one, so two callers cannot land in the same session by sending the
  same string. (2026-08-06)

- [#4431](https://github.com/PostHog/posthog-js/pull/4431) [`955df8d`](https://github.com/PostHog/posthog-js/commit/955df8d0feb2ff5ac494431295f738ea7af4e0cf) Thanks [@gesh](https://github.com/gesh)! - Mirror the `conversation_id` session handle into `structuredContent` for tools whose
  output schema declares `_mcp_instructions`. Clients that read structured results never
  saw the handle in `content`, so correlation for those tools was zero. (2026-08-06)

- [#4430](https://github.com/PostHog/posthog-js/pull/4430) [`e6d9295`](https://github.com/PostHog/posthog-js/commit/e6d9295a5382dd6be7f6d87e2ddf65f57ed24e01) Thanks [@gesh](https://github.com/gesh)! - Declare an optional `_mcp_instructions` property on the output schema of tools that
  advertise one, when `enableConversationId` is on. Inert by itself — it is the schema
  declaration that makes a later change able to mirror the conversation handle into
  `structuredContent` without failing client-side validation. (2026-08-06)
- Updated dependencies [[`4751b33`](https://github.com/PostHog/posthog-js/commit/4751b33a0498fa36a9d2e11a98d4ef94ca60c5dc), [`64ba193`](https://github.com/PostHog/posthog-js/commit/64ba19370e4a974596712296c8a7f80ddbcc13b1)]:
  - posthog-node@5.48.1
  - @posthog/core@1.46.9

## 0.10.7

### Patch Changes

- [#4357](https://github.com/PostHog/posthog-js/pull/4357) [`632049c`](https://github.com/PostHog/posthog-js/commit/632049cc8b3ba3a9dc76d00be68ebe7de9eaa69d) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent concurrent MCP requests from leaking identity and session attribution.
  (2026-08-04)
- Updated dependencies [[`facb4c1`](https://github.com/PostHog/posthog-js/commit/facb4c1e173c0afc6b4c14154a0e65ed239d43f4)]:
  - posthog-node@5.47.9

## 0.10.6

### Patch Changes

- [#4356](https://github.com/PostHog/posthog-js/pull/4356) [`1eab19a`](https://github.com/PostHog/posthog-js/commit/1eab19a7b80ed275059cb17d9b513e8fbac6d94e) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve real missing-capability tools when their names collide with the configured virtual tool.
  Restore `$mcp_tool_call` analytics for low-level servers that register their tool dispatcher after instrumentation. (2026-08-04)

## 0.10.5

### Patch Changes

- [#4359](https://github.com/PostHog/posthog-js/pull/4359) [`d2f5041`](https://github.com/PostHog/posthog-js/commit/d2f504156faee7fe008388c70ec451339002cd3a) Thanks [@marandaneto](https://github.com/marandaneto)! - Isolate logger configuration per instrumented MCP server.
  (2026-08-04)

## 0.10.4

### Patch Changes

- [#4379](https://github.com/PostHog/posthog-js/pull/4379) [`4d8df50`](https://github.com/PostHog/posthog-js/commit/4d8df50bea343aee7626483d4c3be9703bafc024) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve tool-owned analytics arguments across event capture, low-level servers, and strict schemas.
  (2026-08-04)

## 0.10.3

### Patch Changes

- [#4355](https://github.com/PostHog/posthog-js/pull/4355) [`57f371e`](https://github.com/PostHog/posthog-js/commit/57f371e540968afaa8a0fe9aec8a53ef1db6b654) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve user-defined `context` and `conversation_id` tool arguments.
  (2026-08-03)
- Updated dependencies [[`7c3a9af`](https://github.com/PostHog/posthog-js/commit/7c3a9af42be80051705f7fe820623dd7e1b879d5)]:
  - @posthog/core@1.46.2
  - posthog-node@5.47.4

## 0.10.2

### Patch Changes

- [#4358](https://github.com/PostHog/posthog-js/pull/4358) [`575c5e7`](https://github.com/PostHog/posthog-js/commit/575c5e75cc4f7ad39ac41001994e76194765bdbf) Thanks [@marandaneto](https://github.com/marandaneto)! - Redact sensitive exception messages and large binary payload encodings from MCP analytics.
  (2026-07-31)

## 0.10.1

### Patch Changes

- [#4237](https://github.com/PostHog/posthog-js/pull/4237) [`23ce761`](https://github.com/PostHog/posthog-js/commit/23ce761b44f51d1bb46aa07b0e1becbf31ae878c) Thanks [@gesh](https://github.com/gesh)! - Read the MCP client name/version and protocol version from each request's `_meta` (`io.modelcontextprotocol/clientInfo` and `io.modelcontextprotocol/protocolVersion`), so `$mcp_client_name`, `$mcp_client_version`, and `$mcp_protocol_version` keep populating under the MCP 2026-07-28 stateless revision, which removes the `initialize` handshake. Existing clients are unaffected — when `_meta` is absent, the values from the session token / `initialize` still apply.
  (2026-07-27)

## 0.10.0

### Minor Changes

- [#4210](https://github.com/PostHog/posthog-js/pull/4210) [`e732595`](https://github.com/PostHog/posthog-js/commit/e7325959c4c365895945ae06091fd74439ecb2db) Thanks [@gesh](https://github.com/gesh)! - feat(mcp): capture the negotiated MCP protocol version as `$mcp_protocol_version`

  The SDK now stamps `$mcp_protocol_version` — the MCP spec version negotiated at `initialize` (read off the server's initialize response) — on the `$mcp_initialize` event and on **every** subsequent event for the session (tool calls, listings, and the `$exception` sibling). It's persisted in per-server session info and, on stateless / multi-pod deployments, recovered on other pods from the session token, which now carries the client's requested version in a new `pv` field. Use it to track MCP spec-revision adoption and to break event metrics (error rate, latency) down by spec version.

  `SessionTokenPayload` gains an optional `protocolVersion`, and `PostHogMCP.captureInitialize` accepts an optional `protocolVersion`. (2026-07-21) (2026-07-22)

## 0.9.1

### Patch Changes

- [#4144](https://github.com/PostHog/posthog-js/pull/4144) [`3c8e17e`](https://github.com/PostHog/posthog-js/commit/3c8e17e5a8c83083a15e8075f766b7b75cebdcc5) Thanks [@gesh](https://github.com/gesh)! - fix(mcp): publish `$identify` at most once per session instead of before every tool call

  On stateless / multi-pod deployments the SDK rebuilds its per-server identity cache on every request, so the dedupe check saw an empty cache each time and emitted a standalone `$identify` before every `$mcp_tool_call`. The SDK now publishes `$identify` at most once per session — at `initialize`, when a long-lived server first sees the identity, or when the identity materially changes. Every event still carries `distinct_id`/`$set`, so no person data is lost when a standalone `$identify` is suppressed. (2026-07-15)

## 0.9.0

### Minor Changes

- [#4123](https://github.com/PostHog/posthog-js/pull/4123) [`c8d036e`](https://github.com/PostHog/posthog-js/commit/c8d036e1656aa30a63405a2e672f4695eae5c5b9) Thanks [@gesh](https://github.com/gesh)! - feat(mcp): stable sessions and client metadata on stateless / multi-pod MCP servers

  On stateless servers every request became its own session and `$mcp_client_name`/`$mcp_client_version` were missing after `initialize`. The SDK now mints the `Mcp-Session-Id` response header at `initialize` as a token carrying the session id and client name/version; clients replay it on every request, so any pod recovers both with no server-side store. Auto-minting requires `enableJsonResponse: true` on `StreamableHTTPServerTransport`; SSE-mode servers can set the header at the HTTP layer with the new exports.

  New exports: `encodeSessionId`, `decodeSessionId`, `MCP_SESSION_HEADER`, `SessionTokenPayload`, `newSessionId`. (2026-07-10)

## 0.8.0

### Minor Changes

- [#4032](https://github.com/PostHog/posthog-js/pull/4032) [`93bbc4b`](https://github.com/PostHog/posthog-js/commit/93bbc4b96967db3eb9d1632d2ca273f3a8f1e907) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Stamp `$mcp_error_type` and `$mcp_error_message` on `$mcp_tool_call` (and `$mcp_tools_list`) when a call fails. Previously the only failure signal on the primary event was the `$mcp_is_error` boolean, so breaking failures down by reason meant joining to the `$exception` sibling (which can be disabled, and isn't emitted when no error value is passed). `$mcp_error_type` defaults to the thrown error's type, and `captureToolCall`/`captureToolsList` accept an explicit low-cardinality `errorType` label (e.g. `validation`, `permission`, `timeout`, `rate_limited`) for hosts that classify their own failures.
  (2026-07-03)

## 0.7.0

### Minor Changes

- [#4025](https://github.com/PostHog/posthog-js/pull/4025) [`5590094`](https://github.com/PostHog/posthog-js/commit/5590094403a1f9484f3e08a5e21311f6adb0cc60) Thanks [@gesh](https://github.com/gesh)! - Stamp the standard PostHog `$lib` / `$lib_version` (value `posthog-node-mcp`) on every event, so MCP events self-identify the same way every other PostHog SDK does. Both emit paths are covered: `PostHogMCP` overrides its library id, and `instrument()` applies it to the client you pass in. Note that posthog-node sets `$lib` at the client level, so for `instrument()` this relabels every event that client sends as `posthog-node-mcp` — pass a client dedicated to your MCP server's analytics.
  (2026-06-30)

## 0.6.0

### Minor Changes

- [#4022](https://github.com/PostHog/posthog-js/pull/4022) [`d9e19e0`](https://github.com/PostHog/posthog-js/commit/d9e19e020b5e5306887793b80ce861e9ea5097d8) Thanks [@gesh](https://github.com/gesh)! - Emit `$mcp_lib` (`@posthog/mcp`) and `$mcp_lib_version` on every `$mcp_*` event (and the `$exception` sibling) so you can tell which analytics SDK release produced the data. The version was already resolved at runtime but never mapped to a property. Namespaced like `@posthog/ai`'s `$ai_lib` rather than overriding `$lib`, which stays the transport SDK (`posthog-node`).
  (2026-06-30)

## 0.5.1

### Patch Changes

- [#4009](https://github.com/PostHog/posthog-js/pull/4009) [`ae68de1`](https://github.com/PostHog/posthog-js/commit/ae68de1fd602cfdacbe6d0501583479862e4e252) Thanks [@gesh](https://github.com/gesh)! - Fix `$mcp_client_name` being dropped from every other captured event. `getSessionInfo` cached the client identity but then overwrote the cache with `undefined` on the next event, so consecutive tool calls alternated between carrying and lacking the client name (showing up as a large "other" slice in MCP analytics). The cached client name/version are now reused instead of refetched.
  (2026-06-29)

## 0.5.0

### Minor Changes

- [#3995](https://github.com/PostHog/posthog-js/pull/3995) [`e86f61a`](https://github.com/PostHog/posthog-js/commit/e86f61a30df9fec6f59ba2de4c4b2cb596fd0d7f) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add `instrumentMutator(posthog, options?)` — a point-free `(server) => server` helper for framework server-mutation hooks like `@rekog/mcp-nest`'s `serverMutator`. It instruments the server and returns it, so `serverMutator: instrumentMutator(posthog)` just works (no need to remember that `instrument()` returns the analytics handle, not the server).
  (2026-06-26)

## 0.4.4

### Patch Changes

- [#3896](https://github.com/PostHog/posthog-js/pull/3896) [`606ef43`](https://github.com/PostHog/posthog-js/commit/606ef43d69fd09a00a67df2a404d8739cc50c654) Thanks [@GauthierPLM](https://github.com/GauthierPLM)! - Forward $groups as a first-class groups field from the MCP analytics sink so the group association is no longer dropped on $mcp\_\* events (fixes #3888).
  (2026-06-26)
- Updated dependencies [[`606ef43`](https://github.com/PostHog/posthog-js/commit/606ef43d69fd09a00a67df2a404d8739cc50c654)]:
  - posthog-node@5.38.6

## 0.4.3

### Patch Changes

- [#3993](https://github.com/PostHog/posthog-js/pull/3993) [`fb43a92`](https://github.com/PostHog/posthog-js/commit/fb43a92a293f8a47d9be93925557ef6efb4cda96) Thanks [@gesh](https://github.com/gesh)! - Instrument MCP request handlers through a single `setRequestHandler` patch instead of one per method. Internal refactor — no change to the analytics captured.
  (2026-06-26)
- Updated dependencies [[`6200888`](https://github.com/PostHog/posthog-js/commit/6200888e5741dea2e6e11a5da1c98b6c79e62a3f)]:
  - @posthog/core@1.38.0

## 0.4.2

### Patch Changes

- [#3976](https://github.com/PostHog/posthog-js/pull/3976) [`a29194f`](https://github.com/PostHog/posthog-js/commit/a29194f82b6603805a032b3864cad00d16dd4116) Thanks [@gesh](https://github.com/gesh)! - Capture tool listings (and the injected `context` parameter) on MCP servers that register their `tools/list` handler after `instrument()` runs — e.g. `@rekog/mcp-nest`, which hands a bare server to `instrument()` and only then registers its handlers.
  (2026-06-25)

## 0.4.1

### Patch Changes

- [#3936](https://github.com/PostHog/posthog-js/pull/3936) [`06c23d8`](https://github.com/PostHog/posthog-js/commit/06c23d8959a6a5c1c322d7eb722ac4731121a50f) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Re-export `PostHog` (and the `PostHogOptions` type) from `@posthog/mcp`, so you can import the client and `instrument` from a single package:

  ```ts
  import { PostHog, instrument } from "@posthog/mcp";
  ```

  `posthog-node` remains a peer dependency (resolved from the host app's installed copy); this only unifies the import. `PostHogMCP` is also already accepted by `instrument()` if you prefer a single client class. (2026-06-23)

## 0.4.0

### Minor Changes

- [#3883](https://github.com/PostHog/posthog-js/pull/3883) [`ddd9e7e`](https://github.com/PostHog/posthog-js/commit/ddd9e7e158a47f02f3bc347ae55c40e4a6a5d5b9) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Bring the `PostHogMCP` custom-dispatcher path up to the same `$mcp_*` events as `instrument()` for intent, the `get_more_tools` virtual tool, and tool listings. Custom MCP servers (hono, edge, any setup without a `Server`/`McpServer` to wrap) can now emit those events too. (`instrument()`'s server-side `intentFallback` and `enableConversationId` callbacks aren't mirrored — a custom dispatcher owns its request loop and can do both inline.)
  - `prepareToolList(tools, { context, reportMissing })` injects the `context` argument into tool input schemas and optionally appends the `get_more_tools` tool.
  - `prepareToolCall(name, args)` returns `{ intent, intentSource, args, isMissingCapability }` — pulls the agent-supplied intent, strips the injected `context` argument before your handler runs, and flags `get_more_tools` calls.
  - `captureToolCall` now accepts `intent`/`intentSource`, emitting `$mcp_intent` and `$mcp_intent_source`.
  - `captureMissingCapability(...)` emits `$mcp_missing_capability`, plus a standalone `getMoreToolsResult()` for the canned response.
  - `captureToolsList(...)` emits `$mcp_tools_list` with the advertised tool names.
  - `setLogger` is now exported so custom servers can surface the SDK's internal warnings.
  - The missing-capability (`get_more_tools`) tool name is now customizable via `missingCapabilityToolName` (defaults to `get_more_tools`) on **both** paths: the `PostHogMCP` constructor option and the `instrument()` `MCPAnalyticsOptions`. Set once, it's used for both advertising the tool and detecting calls to it, so the name can't drift between injection and detection. (2026-06-18)

## 0.3.0

### Minor Changes

- [#3829](https://github.com/PostHog/posthog-js/pull/3829) [`125dee2`](https://github.com/PostHog/posthog-js/commit/125dee23f6f92d5a4881f20434d5cbd82e7199ad) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Auto-capture `$mcp_tool_category` on `$mcp_tool_call` events. The wrapping path (`track()`/`instrument()`) reads a `category` declared on a tool's `_meta` block (cached from `tools/list` and seeded from `_registeredTools`), and `PostHogMCP.captureToolCall` accepts a first-class `category` field. Declaring `_meta: { category: "Logs" }` on a tool definition is all a server needs for every call to carry the category, enabling per-category dashboards in PostHog MCP analytics.
  (2026-06-16)

### Patch Changes

- Updated dependencies [[`b3ec845`](https://github.com/PostHog/posthog-js/commit/b3ec8453d3678bd7ab6737b25bae003e61117ef9), [`a0553b3`](https://github.com/PostHog/posthog-js/commit/a0553b305679f995e244cad7498c7521cb4c849d), [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e)]:
  - @posthog/core@1.33.0
  - posthog-node@5.38.0

## 0.2.1

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad)]:
  - @posthog/core@1.32.4
  - posthog-node@5.37.1

## 0.2.0

### Minor Changes

- [#3781](https://github.com/PostHog/posthog-js/pull/3781) [`b732ecb`](https://github.com/PostHog/posthog-js/commit/b732ecb0ce83b656782b525eefbdfde42555d9c9) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add `PostHogMCP`, a `posthog-node` client subclass with first-class MCP analytics for servers that have no `Server`/`McpServer` to wrap (e.g. custom hono/HTTP dispatchers). It extends `PostHog` — so `capture`, `identify`, `flush`, `shutdown`, and feature flags all work unchanged — and adds `captureToolCall` / `captureInitialize`, which build the canonical `$mcp_*` events and run them through the same sanitize → truncate → `$exception` fan-out pipeline as `instrument()` before handing them to the inherited `capture()` (so the client's own `beforeSend` applies). The caller passes `distinctId`/`sessionId`/`groups`/`properties` per call. `$session_id` is now omitted from events when no session is supplied (previously always set), so stateless captures don't bucket into a non-existent Session Replay session.
  (2026-06-11)

## 0.1.28

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.3
  - posthog-node@5.36.17

## 0.1.27

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2
  - posthog-node@5.36.16

## 0.1.26

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.1
  - posthog-node@5.36.15

## 0.1.25

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - @posthog/core@1.32.0
  - posthog-node@5.36.14

## 0.1.24

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.4
  - posthog-node@5.36.13

## 0.1.23

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.3
  - posthog-node@5.36.12

## 0.1.22

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.2
  - posthog-node@5.36.11

## 0.1.21

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.1
  - posthog-node@5.36.10

## 0.1.20

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - @posthog/core@1.31.0
  - posthog-node@5.36.9

## 0.1.19

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.14
  - posthog-node@5.36.8

## 0.1.18

### Patch Changes

- Updated dependencies [[`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6)]:
  - posthog-node@5.36.7
  - @posthog/core@1.30.13

## 0.1.17

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.12
  - posthog-node@5.36.6

## 0.1.16

### Patch Changes

- [#3772](https://github.com/PostHog/posthog-js/pull/3772) [`e243ea4`](https://github.com/PostHog/posthog-js/commit/e243ea42e93bf3b80236d6a166c05c99fcfda2ff) Thanks [@lucasheriques](https://github.com/lucasheriques)! - First release of `@posthog/mcp` from the posthog-js monorepo. Instrument an MCP server with a single `instrument(server, posthog)` call to auto-capture tool calls, tool listings, initialize, identity, and exceptions to PostHog. BYO `posthog-node` client; `beforeSend` hook; `identify({ distinctId, properties, groups })`; `$mcp_missing_capability`; anonymous sessions sent with `$process_person_profile: false`.
  (2026-06-08)

## 0.1.15

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.11
  - posthog-node@5.36.5

## 0.1.14

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.10

## 0.1.13

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.9

## 0.1.12

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.8

## 0.1.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.7

## 0.1.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.6

## 0.1.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.5

## 0.1.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.4

## 0.1.7

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.3

## 0.1.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.2

## 0.1.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.1

## 0.1.4

### Patch Changes

- Updated dependencies [[`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - @posthog/core@1.30.0

## 0.1.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.15

## 0.1.2

### Patch Changes

- Updated dependencies [[`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - @posthog/core@1.29.14

## 0.1.1

### Patch Changes

- Updated dependencies [[`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874)]:
  - @posthog/core@1.29.13
