# posthog-ai

## 8.26.3

### Patch Changes

- [#6364](https://github.com/PostHog/posthog-js/pull/6364) [`a0acecf`](https://github.com/PostHog/posthog-js/commit/a0acecfde53fa9924347f8a1fd90c85c990ada67) Thanks [@pacocartones](https://github.com/pacocartones)! - Capture every part of a Gemini system instruction, not just the first
  (2026-12-30)

- [#6297](https://github.com/PostHog/posthog-js/pull/6297) [`80203bb`](https://github.com/PostHog/posthog-js/commit/80203bb02dd76af3e30f6ae97d541ca34624ad3c) Thanks [@abhiramshaji-cyber](https://github.com/abhiramshaji-cyber)! - Record provider-executed tool results (such as web search and image generation) as `tool-result` items in Vercel AI SDK output, redacting base64 media and bounding size by default. Streamed output keeps reasoning, text, tool calls and tool results in the order they started.
  (2026-12-30)
- Updated dependencies [[`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d), [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31)]:
  - @posthog/core@1.74.9
  - posthog-node@6.14.1

## 8.26.2

### Patch Changes

- [#5865](https://github.com/PostHog/posthog-js/pull/5865) [`de27885`](https://github.com/PostHog/posthog-js/commit/de27885ae752ec0162d37bc5731641b66ca7706d) Thanks [@sarankumar1325](https://github.com/sarankumar1325)! - Stop counting Google Search retrieval tokens as Gemini input tokens, which Google does not bill; tokens from URL context, Code Execution and File Search still count.
  (2026-12-29)

- [#6376](https://github.com/PostHog/posthog-js/pull/6376) [`e8b1c32`](https://github.com/PostHog/posthog-js/commit/e8b1c328e54f2f45b3a2d1f354939c57d28c66a8) Thanks [@abhiramshaji-cyber](https://github.com/abhiramshaji-cyber)! - Send `$ai_tools` for OpenAI and Azure OpenAI `responses.parse` calls that pass tools
  (2026-12-29)
- Updated dependencies [[`d255554`](https://github.com/PostHog/posthog-js/commit/d2555543aa0ed3ae27fc6ced8ea794ff737a72c5), [`9254393`](https://github.com/PostHog/posthog-js/commit/9254393d01acd4f4d0aeac899c96ebaf3c1cab3b), [`617f2ce`](https://github.com/PostHog/posthog-js/commit/617f2ce2773123599bdf1e1a3ab4c82fb888fc2a)]:
  - posthog-node@6.14.0
  - @posthog/core@1.74.8

## 8.26.1

### Patch Changes

- [#6378](https://github.com/PostHog/posthog-js/pull/6378) [`6f9ba72`](https://github.com/PostHog/posthog-js/commit/6f9ba729d84e188b97d3bd97ecbe25808b7e4c94) Thanks [@abhiramshaji-cyber](https://github.com/abhiramshaji-cyber)! - Capture Gemini file, code execution and server-side tool parts instead of dropping them
  (2026-12-29)
- Updated dependencies [[`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7)]:
  - @posthog/core@1.74.7
  - posthog-node@6.13.6

## 8.26.0

### Minor Changes

- [#6301](https://github.com/PostHog/posthog-js/pull/6301) [`7f1445b`](https://github.com/PostHog/posthog-js/commit/7f1445b63454d713ee51cd82d526ac7a88189c3d) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Add `wrapOpenAI`, `wrapAnthropic` and `wrapGoogleGenAI` to instrument an existing SDK client, and deprecate the `PostHog*` client classes, which now call them.
  (2026-12-23)

## 8.25.3

### Patch Changes

- [#6275](https://github.com/PostHog/posthog-js/pull/6275) [`d4adcb6`](https://github.com/PostHog/posthog-js/commit/d4adcb67a8c44c2f79a8aa5335a50bab76bd9930) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - `PostHogADKPlugin` now sends `$ai_time_to_first_token` on `$ai_generation` events for streamed model calls, timed from the request to the first streamed text, thought, function call or media. This matches the other integrations. Calls that don't stream are unchanged.
  (2026-12-18)

## 8.25.2

### Patch Changes

- [#6255](https://github.com/PostHog/posthog-js/pull/6255) [`b961017`](https://github.com/PostHog/posthog-js/commit/b96101782fe689a976c1d2daec78bf5f4c031a29) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Fix streaming cost calculation for Vercel AI SDK calls by sending the provider's original usage in `$ai_usage`
  (2026-12-17)
- Updated dependencies [[`1589227`](https://github.com/PostHog/posthog-js/commit/1589227dc4f2a10145310c518744c32930b714fa)]:
  - @posthog/core@1.73.8
  - posthog-node@6.10.3

## 8.25.1

### Patch Changes

- [#6251](https://github.com/PostHog/posthog-js/pull/6251) [`01bded6`](https://github.com/PostHog/posthog-js/commit/01bded6941fab1c29b813e4ec9810f23e02a7ca0) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - OpenTelemetry requests stay under PostHog's size limit when span names, error messages or links need escaping, and queued spans are counted at their full size.
  (2026-12-17)
- Updated dependencies [[`01bded6`](https://github.com/PostHog/posthog-js/commit/01bded6941fab1c29b813e4ec9810f23e02a7ca0)]:
  - posthog-node@6.10.2

## 8.25.0

### Minor Changes

- [#6235](https://github.com/PostHog/posthog-js/pull/6235) [`b7b64e2`](https://github.com/PostHog/posthog-js/commit/b7b64e20f1ef2f8d485d1e67b13b4e61f33e8425) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - OpenTelemetry: `enableFullAiCapture` now keeps base64 media in exported spans, read from the `client` by `PostHogSpanProcessor` when that client is for the same project and from a new `enableFullAiCapture` option on `PostHogTraceExporter`. Media is still replaced by placeholders by default. Spans too large for one request are now sent without their content, with `$ai_content_removal_reason`, instead of failing the whole request; a span still too large without its content is dropped with a warning. `PostHogSpanProcessor` also stops admitting spans, with one warning, while 100,000,000 bytes of spans wait to be exported.
  (2026-12-16)

## 8.24.10

### Patch Changes

- [#6186](https://github.com/PostHog/posthog-js/pull/6186) [`716dcb5`](https://github.com/PostHog/posthog-js/commit/716dcb502cfc71bee7889cb6511d60b731638df9) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - The LangChain callback handler now sends `$ai_time_to_first_token` on `$ai_generation` events for streamed runs, matching the OpenAI, Anthropic, Gemini and Vercel integrations. Runs that don't stream are unchanged. Cache hits, which replay the cached text through the token callback, don't get the property either.
  (2026-12-16)

- [#6150](https://github.com/PostHog/posthog-js/pull/6150) [`b9abc2e`](https://github.com/PostHog/posthog-js/commit/b9abc2e0062b7c1101fd881cb2317ed239313963) Thanks [@shuaiyafei](https://github.com/shuaiyafei)! - Compile prompt variables with non-ASCII letters and numbers.
  (2026-12-16)

- [#6214](https://github.com/PostHog/posthog-js/pull/6214) [`ea542a5`](https://github.com/PostHog/posthog-js/commit/ea542a5b284c17ade4f55c561900172a22f7db43) Thanks [@Shubham0523](https://github.com/Shubham0523)! - Record the model named by a Vercel AI SDK stream's response-metadata part as `$ai_model`, as doGenerate already does
  (2026-12-16)
- Updated dependencies [[`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb), [`7b3efa0`](https://github.com/PostHog/posthog-js/commit/7b3efa04499a48c7aaa9f28b3774d09b6513bf46), [`cbb0476`](https://github.com/PostHog/posthog-js/commit/cbb04764a2f3d3b684f1b6096b00df3f08521858), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3)]:
  - @posthog/core@1.73.5
  - posthog-node@6.10.1

## 8.24.9

### Patch Changes

- [#6185](https://github.com/PostHog/posthog-js/pull/6185) [`474856d`](https://github.com/PostHog/posthog-js/commit/474856df4de77f36438444a9d5ba9c1b56753c4e) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - The Claude Agent SDK integration now leaves `redacted_thinking` blocks out of `$ai_output_choices`, like the Anthropic integration, instead of recording them as a stringified `text` item.
  (2026-12-15)

- [#6098](https://github.com/PostHog/posthog-js/pull/6098) [`2233789`](https://github.com/PostHog/posthog-js/commit/223378950d0458016c444a06190ccacb1758eaf4) Thanks [@pacocartones](https://github.com/pacocartones)! - Stop Gemini streams from logging an SDK warning for every chunk with a function call, inline data or more than one candidate.
  (2026-12-15)

## 8.24.8

### Patch Changes

- [#6184](https://github.com/PostHog/posthog-js/pull/6184) [`e0bb8f5`](https://github.com/PostHog/posthog-js/commit/e0bb8f538a788b8f4b741cda801abcc1142a35ac) Thanks [@akash20-09](https://github.com/akash20-09)! - Fix double-counting of cached Claude input tokens when tracing OpenRouter calls with Vercel AI SDK v5.
  (2026-12-14)
- Updated dependencies [[`d0df8cb`](https://github.com/PostHog/posthog-js/commit/d0df8cbc4589b4c74d17b2d9e5e50ac22a958de8)]:
  - posthog-node@6.9.2

## 8.24.7

### Patch Changes

- [#6165](https://github.com/PostHog/posthog-js/pull/6165) [`09ba074`](https://github.com/PostHog/posthog-js/commit/09ba074ca152118dfb4012ba008d98bfc729b113) Thanks [@abhiramshaji-cyber](https://github.com/abhiramshaji-cyber)! - Capture `source` parts from Vercel AI SDK streams in `$ai_output_choices`, matching what non streamed calls already record.
  (2026-12-14)

## 8.24.6

### Patch Changes

- [#6106](https://github.com/PostHog/posthog-js/pull/6106) [`dfa8b89`](https://github.com/PostHog/posthog-js/commit/dfa8b8912e0b969834845f187743b9ef0524a461) Thanks [@ioannisj](https://github.com/ioannisj)! - Keep OpenTelemetry exports to PostHog at 100 AI spans per request, so large flushes are no longer rejected.
  (2026-12-10)

## 8.24.5

### Patch Changes

- [#6139](https://github.com/PostHog/posthog-js/pull/6139) [`a2a6d0e`](https://github.com/PostHog/posthog-js/commit/a2a6d0ef9f584687959478f9ffb57ed1c0cd0600) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - Fix Gemini Interactions dropping thought summaries: `thought` steps are now captured as `reasoning` in `$ai_output_choices`, and streamed `thought_summary` deltas start `$ai_time_to_first_token`.
  (2026-12-10)

## 8.24.4

### Patch Changes

- [#6136](https://github.com/PostHog/posthog-js/pull/6136) [`80fdfa5`](https://github.com/PostHog/posthog-js/commit/80fdfa5e524cd7d4c667afe6ec2978738407c544) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - Fix Gemini `generateContentStream` time to first token ignoring streamed thought parts, so `$ai_time_to_first_token` no longer includes the whole thinking phase when `includeThoughts` is on.
  (2026-12-09)

## 8.24.3

### Patch Changes

- [#6080](https://github.com/PostHog/posthog-js/pull/6080) [`357ae51`](https://github.com/PostHog/posthog-js/commit/357ae51fc469b3b199118e3983b26d1a64a64eb8) Thanks [@marandaneto](https://github.com/marandaneto)! - Type-check apps that use `@posthog/ai` without installing every provider SDK. The root types no longer import `@ai-sdk/provider`, `openai`, or `@anthropic-ai/sdk`, and provider subpaths no longer import other providers' SDKs.
  (2026-12-09)
- Updated dependencies [[`d864878`](https://github.com/PostHog/posthog-js/commit/d8648783c559b32a87deba8f2a04b1642104d147)]:
  - posthog-node@6.8.4

## 8.24.2

### Patch Changes

- [#6090](https://github.com/PostHog/posthog-js/pull/6090) [`7522b74`](https://github.com/PostHog/posthog-js/commit/7522b7417488df07525e584c179147ef73e0645f) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Capture Anthropic thinking tokens as `$ai_reasoning_tokens` in the LangChain callback handler.
  (2026-12-08)

## 8.24.1

### Patch Changes

- [#5954](https://github.com/PostHog/posthog-js/pull/5954) [`2c9b118`](https://github.com/PostHog/posthog-js/commit/2c9b1186e804160fa24f49de1d10cca4b5245392) Thanks [@dependabot](https://github.com/apps/dependabot)! - Support @google/genai 2.32 Gemini Interactions: close the HTTP connection when a stream is cancelled and sum token usage across automatic continuation hops. On 2.32+, retries of one continuation hop share that hop's `httpOptions.timeout`.
  (2026-12-04)

## 8.24.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - posthog-node@6.5.0

## 8.23.2

### Patch Changes

- [#5902](https://github.com/PostHog/posthog-js/pull/5902) [`5d67bd1`](https://github.com/PostHog/posthog-js/commit/5d67bd155db70c74b5a17ce9c9ca76612451cbd3) Thanks [@ayannabansal](https://github.com/ayannabansal)! - Prompts.compile() no longer replaces placeholders such as {{constructor}} or {{toString}} with inherited object properties when no matching variable is provided
  (2026-11-30)
- Updated dependencies [[`a030387`](https://github.com/PostHog/posthog-js/commit/a030387a755f7a1d21abc6faf3064c10ca6315c5)]:
  - @posthog/core@1.69.4

## 8.23.1

### Patch Changes

- [#5899](https://github.com/PostHog/posthog-js/pull/5899) [`470b06c`](https://github.com/PostHog/posthog-js/commit/470b06c7224398c526a3bf8d917f9152e5e73bbb) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - The prompt fetch error for a 403 now names the `llm_prompt:read` scope, and the `personalApiKey` option documents that a project secret API key (`phs_`) works as well as a personal API key.
  (2026-11-30)

## 8.23.0

### Minor Changes

- [#5906](https://github.com/PostHog/posthog-js/pull/5906) [`d64cdee`](https://github.com/PostHog/posthog-js/commit/d64cdeeca207e1e13c2d78fc54448fc9ebd75eb7) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Select experiment scorer versions and manage experiment formulas and suite defaults for offline evaluations.
  (2026-11-27)

## 8.22.5

### Patch Changes

- [#5890](https://github.com/PostHog/posthog-js/pull/5890) [`50b5b2e`](https://github.com/PostHog/posthog-js/commit/50b5b2e290d282b0fa66817018fa37c7785b75d3) Thanks [@bernatixer](https://github.com/bernatixer)! - Genkit telemetry now masks any key ending in a credential word, such as `refresh_token`, `SecretAccessKey`, `oauth_token_secret` or `cookies`, in tool output and model messages, including tool output returned as JSON text. String values in Gemini tool definitions are scanned the same way on every integration, so a URL with `?api_key=` is masked there too.
  (2026-11-26)

## 8.22.4

### Patch Changes

- [#5900](https://github.com/PostHog/posthog-js/pull/5900) [`b96c919`](https://github.com/PostHog/posthog-js/commit/b96c91946a997efc32f6043e354356274db4f89e) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop the LangChain callback handler from double-billing cached tokens for Claude models served through OpenAI-compatible providers.
  (2026-11-26)

- [#5900](https://github.com/PostHog/posthog-js/pull/5900) [`b96c919`](https://github.com/PostHog/posthog-js/commit/b96c91946a997efc32f6043e354356274db4f89e) Thanks [@marandaneto](https://github.com/marandaneto)! - Report input and output tokens for LangChain providers that return snake_case token usage, such as ChatOpenRouter, instead of 0.
  (2026-11-26)
- Updated dependencies [[`53a87b0`](https://github.com/PostHog/posthog-js/commit/53a87b09a3ccce9090e7b366d349fdab5706c729)]:
  - posthog-node@6.2.0

## 8.22.3

### Patch Changes

- [#5898](https://github.com/PostHog/posthog-js/pull/5898) [`af86965`](https://github.com/PostHog/posthog-js/commit/af869657541cf91925cafba923bf5e75dda4515f) Thanks [@susheelg1197](https://github.com/susheelg1197)! - Gemini `generateContentStream` now captures image and other inline data output parts in `$ai_output_choices`, formatted and redacted like `generateContent`, and an inline data chunk sets `$ai_time_to_first_token`.
  (2026-11-26)
- Updated dependencies [[`11a927d`](https://github.com/PostHog/posthog-js/commit/11a927daeef9260566d58d05fe80a5a2bb889524)]:
  - posthog-node@6.1.1

## 8.22.2

### Patch Changes

- [#5868](https://github.com/PostHog/posthog-js/pull/5868) [`9079e1e`](https://github.com/PostHog/posthog-js/commit/9079e1e5e025be7874a95bf1dbbfcb478821989e) Thanks [@efekamak](https://github.com/efekamak)! - Redact `headers` and `authorization` credentials on Google Gemini Interactions `type: 'mcp_server'` tool definitions in `$ai_tools` and OpenTelemetry tool definition attributes.
  (2026-11-25)

- [#5879](https://github.com/PostHog/posthog-js/pull/5879) [`dc2afc0`](https://github.com/PostHog/posthog-js/commit/dc2afc0b42b2973cb9bda5f85b947962bbea5f81) Thanks [@bernatixer](https://github.com/bernatixer)! - `$ai_tools` masks the credentials in Gemini tool definitions with `[REDACTED]`, with or without privacy mode: every `apiKey`, `apiAuth`, `authConfig`, and `headers` inside a built-in tool's config, such as `retrieval`, `googleMaps`, `exaAiSearch`, `parallelAiSearch`, and `mcpServers`. Function declarations are not masked. The tools you pass in are not modified.
  (2026-11-25)
- Updated dependencies [[`02cd844`](https://github.com/PostHog/posthog-js/commit/02cd8447ca7c23f8536eacab2ad33150f139ad5b), [`771b556`](https://github.com/PostHog/posthog-js/commit/771b556c8e6c2fdf84c151db44bbf67b7184e6ec), [`06692d2`](https://github.com/PostHog/posthog-js/commit/06692d28a5c09687b04e5b5b6ad8bdd46f10dae2)]:
  - posthog-node@6.1.0

## 8.22.1

### Patch Changes

- [#5860](https://github.com/PostHog/posthog-js/pull/5860) [`4288b33`](https://github.com/PostHog/posthog-js/commit/4288b33c33107a949657f6c6d316f34a4fe94734) Thanks [@utsxvrai](https://github.com/utsxvrai)! - Keep the choices of an `n > 1` streamed OpenAI chat completion apart in `$ai_output_choices`, one message per choice as non-streamed calls already do, and take `$ai_stop_reason` from the first choice.
  (2026-11-25)

## 8.22.0

### Minor Changes

- [#5835](https://github.com/PostHog/posthog-js/pull/5835) [`6e58c08`](https://github.com/PostHog/posthog-js/commit/6e58c08a93903cf46a1e78ced42a90f9b9dd1c37) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Read revisions, correct scores, and update or delete accepted offline evaluation items, results, and payloads.
  (2026-11-20)

## 8.21.1

### Patch Changes

- [#5764](https://github.com/PostHog/posthog-js/pull/5764) [`93a47d8`](https://github.com/PostHog/posthog-js/commit/93a47d8b3c9e6f16fc9015f56c7ef1caa8ef8030) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - fix(ai): stop logging a parse error for streamed Anthropic tool calls that take no arguments
  (2026-11-18)

## 8.21.0

### Minor Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - With posthog-node 6.x.x, every AI event is sent through `captureAi` on the capture v1 AI lane, and `enableFullAiCapture` only controls truncation and media redaction. With posthog-node 5.x.x, nothing changes: AI events use `capture` unless `enableFullAiCapture` is set.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Add per-event options for posthog-node: `posthogOptions` on wrapped provider calls and `withTracing()`, and `options` on the LangChain, OpenAI Agents, Claude Agent SDK, Google ADK and Genkit integrations. An event with no distinct id still has person processing turned off. On posthog-node 6.x.x, AI events carry person processing only as the `process_person_profile` option. On posthog-node 5.x.x, each option that version knows is sent in the form it reads, and other keys are dropped. OpenAI Agents `instrument()` now passes every processor option, including `options` and `onError`, to the processor it registers.
  (2026-11-17)

### Patch Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Genkit spans and `@posthog/mcp` events with no user distinct id set the `process_person_profile: false` event option on posthog-node 6.x.x, so a registered or context `process_person_profile: true` option no longer creates a person for each trace or session. Genkit also counts an empty or whitespace-only distinct id as missing.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Export the table of per-event options and the event properties posthog-node 5.x.x reads instead, so posthog-node, `@posthog/ai` and `@posthog/mcp` share one copy.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - `@posthog/ai` now recognizes posthog-node 6.x.x by its `registerOptions` method instead of by `getLibraryVersion()`. A posthog-node 6.x.x client whose version a wrapper or subclass overrides, for example `@posthog/mcp`, no longer sends its AI events to the analytics endpoint. posthog-node 5.x.x clients still use `capture()` unless `enableFullAiCapture` is on.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Supports posthog-node 6.x.x. Exception autocapture passes an options object to `captureException` when the client is posthog-node 6.x.x, and positional arguments for posthog-node 5.x.x.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - An AI event with no user distinct id now also sets the `process_person_profile: false` event option, so with posthog-node 6.x.x it stays personless even when a context or registered option turns person processing on. An empty or whitespace-only distinct id now counts as missing in every integration, so the event uses the trace or run id and stays personless.
  (2026-11-17)
- Updated dependencies [[`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff)]:
  - @posthog/core@1.69.0
  - posthog-node@6.0.0

## 8.20.2

### Patch Changes

- [#5533](https://github.com/PostHog/posthog-js/pull/5533) [`50197f0`](https://github.com/PostHog/posthog-js/commit/50197f0becfec65aa00a8ce7e23b41f4324ce89e) Thanks [@yoarajota](https://github.com/yoarajota)! - Keep an object that appears twice in the input of a captured AI generation. The second occurrence was replaced with `null`.
  (2026-11-16)

## 8.20.1

### Patch Changes

- [#5728](https://github.com/PostHog/posthog-js/pull/5728) [`74013ba`](https://github.com/PostHog/posthog-js/commit/74013ba51f537a0bf09bfbf1289f5d932471e5ab) Thanks [@mindulle](https://github.com/mindulle)! - Widen the supported `@anthropic-ai/sdk` peer range to `>=0.112.3 <2.0.0` and `@google/genai` to `^1.52.0 || ^2.18.0 || ^3.0.0` to support current SDK majors.
  (2026-11-16)

## 8.20.0

### Minor Changes

- [#5678](https://github.com/PostHog/posthog-js/pull/5678) [`22d5e11`](https://github.com/PostHog/posthog-js/commit/22d5e11dd3703428407dec60d7ff47c33e93c43f) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Support versioned composite scorers, formula validation, and dependency-safe offline evaluation uploads.
  (2026-11-12)

## 8.19.3

### Patch Changes

- [#5691](https://github.com/PostHog/posthog-js/pull/5691) [`3e62421`](https://github.com/PostHog/posthog-js/commit/3e62421400861f2b5a60718bc67c542bd2ffccfd) Thanks [@shehjaddev](https://github.com/shehjaddev)! - Streamed OpenAI chat completions now keep custom tool calls in `$ai_output_choices`, the same way non-streaming completions do.
  (2026-11-12)

## 8.19.2

### Patch Changes

- [#5604](https://github.com/PostHog/posthog-js/pull/5604) [`a516cf3`](https://github.com/PostHog/posthog-js/commit/a516cf35e2d038dde186c3302c0a72c3252f5c4d) Thanks [@smitp1402](https://github.com/smitp1402)! - Capture reasoning tokens from OpenAI Agents SDK Responses API spans in `$ai_reasoning_tokens`
  (2026-11-10)

- [#5622](https://github.com/PostHog/posthog-js/pull/5622) [`7d96fa3`](https://github.com/PostHog/posthog-js/commit/7d96fa3c69247dc7e7cfc9969099864a2ac17451) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Capture custom tool calls in OpenAI Responses API output.
  (2026-11-10)

## 8.19.1

### Patch Changes

- [#5624](https://github.com/PostHog/posthog-js/pull/5624) [`567c5b7`](https://github.com/PostHog/posthog-js/commit/567c5b73c8125bad4baf69549ea3387b604e9190) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - OpenAI Agents `instrument()` now passes `onError` to the tracing processor it registers. It was accepted but ignored, so processor failures stayed silent.
  (2026-11-10)
- Updated dependencies [[`fb313fe`](https://github.com/PostHog/posthog-js/commit/fb313fe7f5259fc104cff213aa07c24d03fbfd23), [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082), [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082)]:
  - posthog-node@5.65.0
  - @posthog/core@1.66.0

## 8.19.0

### Minor Changes

- [#5625](https://github.com/PostHog/posthog-js/pull/5625) [`a93bee2`](https://github.com/PostHog/posthog-js/commit/a93bee2f32562f0f901c97d89aa8fa7e09b39cf5) Thanks [@tokerson](https://github.com/tokerson)! - Support `openai` 7 alongside 6, and type `embeddings.create` with `encoding_format: 'base64'` as returning base64 strings.
  (2026-11-09)

## 8.18.6

### Patch Changes

- [#5609](https://github.com/PostHog/posthog-js/pull/5609) [`eb11f00`](https://github.com/PostHog/posthog-js/commit/eb11f00d30c734d2de3a5f71aa7d814343588a9f) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Report `$ai_reasoning_tokens` for Anthropic calls from `usage.output_tokens_details.thinking_tokens`, in the wrapper (streaming and non-streaming) and in the Claude Agent SDK processor.
  (2026-11-09)

## 8.18.5

### Patch Changes

- [#5556](https://github.com/PostHog/posthog-js/pull/5556) [`b63702f`](https://github.com/PostHog/posthog-js/commit/b63702f5ae225e7a4b1b8cc9e5bbbb9aa32422d9) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Genkit: redact credentials in model messages, so a credential that a tool returns no longer reaches `$ai_input`.
  (2026-11-05)

## 8.18.4

### Patch Changes

- [#5563](https://github.com/PostHog/posthog-js/pull/5563) [`b1bbf31`](https://github.com/PostHog/posthog-js/commit/b1bbf31ab34b99bca0da47ee031fc7b420504f19) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Keep the refusal text of OpenAI Responses API outputs instead of dropping it from the captured `$ai_output_choices`
  (2026-11-05)

- [#5555](https://github.com/PostHog/posthog-js/pull/5555) [`a129e9f`](https://github.com/PostHog/posthog-js/commit/a129e9f726c52aa9ab15db949c42b1292df21c84) Thanks [@smitp1402](https://github.com/smitp1402)! - Count Gemini Interactions tool-use tokens in the captured input tokens.
  (2026-11-05)

## 8.18.3

### Patch Changes

- [#5530](https://github.com/PostHog/posthog-js/pull/5530) [`9909fee`](https://github.com/PostHog/posthog-js/commit/9909feeefd495083690af31b4c77227c2778af2a) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix loading and constructing the OpenTelemetry span processor in bundled Cloudflare Workers.
  (2026-11-03)

## 8.18.2

### Patch Changes

- [#5520](https://github.com/PostHog/posthog-js/pull/5520) [`af74347`](https://github.com/PostHog/posthog-js/commit/af743477efddf80180d06c09c9b3bd9b12280f07) Thanks [@bernatixer](https://github.com/bernatixer)! - Vercel AI SDK file capture: keep provider file IDs like `file-abc123` as they are instead of turning them into data URLs, use the same placeholder for an over-budget file however it was passed, and skip encoding output files in privacy mode
  (2026-11-02)
- Updated dependencies [[`3fbb667`](https://github.com/PostHog/posthog-js/commit/3fbb66717cd21013241fdb9b81639e2b4730ad85)]:
  - @posthog/core@1.62.1

## 8.18.1

### Patch Changes

- [#5496](https://github.com/PostHog/posthog-js/pull/5496) [`3611fd2`](https://github.com/PostHog/posthog-js/commit/3611fd2fab0559cb59046114493726619c8e14c2) Thanks [@bernatixer](https://github.com/bernatixer)! - Capture Vercel AI SDK file parts passed as bytes instead of recording "raw files not supported"
  (2026-11-02)

## 8.18.0

### Minor Changes

- [#5381](https://github.com/PostHog/posthog-js/pull/5381) [`bac61c2`](https://github.com/PostHog/posthog-js/commit/bac61c26d5b5f16b60936dc6cbb823364e1f9c48) Thanks [@Brian-1812](https://github.com/Brian-1812)! - Add a Genkit integration that captures flows, model calls, embedder calls and tool calls as AI observability events
  (2026-11-02)

## 8.17.2

### Patch Changes

- [#5439](https://github.com/PostHog/posthog-js/pull/5439) [`a22cbec`](https://github.com/PostHog/posthog-js/commit/a22cbecd47f5a727747e1113c5c0be992cbeda1d) Thanks [@posthog](https://github.com/apps/posthog)! - Fix `@posthog/ai/otel` so that it loads with OpenTelemetry JS 3.x, which has no `@opentelemetry/sdk-trace-base`.
  (2026-10-29)

## 8.17.1

### Patch Changes

- [#5478](https://github.com/PostHog/posthog-js/pull/5478) [`aa4ed5d`](https://github.com/PostHog/posthog-js/commit/aa4ed5deb82510af1b684988e4fe83739f02b7c2) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Capture an `$ai_generation` error event when an OpenAI, Azure OpenAI or Anthropic call with `stream: true` fails before the stream opens (for example a 401, 429 or invalid model). Before, only the non-streaming call captured those errors.
  (2026-10-29)

## 8.17.0

### Minor Changes

- [#5438](https://github.com/PostHog/posthog-js/pull/5438) [`acdbdd2`](https://github.com/PostHog/posthog-js/commit/acdbdd2123cb379fae9f0615ee0e9ef627fbe8f9) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Add per-item model attribution to offline evaluations and dataset execution conversion.
  (2026-10-26)

## 8.16.3

### Patch Changes

- [#5353](https://github.com/PostHog/posthog-js/pull/5353) [`6970c88`](https://github.com/PostHog/posthog-js/commit/6970c88fad3500e385d5d33f8f6cf30684224be5) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Capture streamed OpenAI-compatible tool calls that arrive without an index.
  (2026-10-23)

## 8.16.2

### Patch Changes

- [#5385](https://github.com/PostHog/posthog-js/pull/5385) [`faacff0`](https://github.com/PostHog/posthog-js/commit/faacff022eb958e3c2180c6d9867f5568fdf4237) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Apply the client `privacyMode` option to AI integrations, keep prompts out of errors, provider metadata and OTel spans in privacy mode, and redact MCP tool credentials
  (2026-10-23)
- Updated dependencies [[`faacff0`](https://github.com/PostHog/posthog-js/commit/faacff022eb958e3c2180c6d9867f5568fdf4237), [`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d)]:
  - posthog-node@5.57.1
  - @posthog/core@1.60.1

## 8.16.1

### Patch Changes

- [#5355](https://github.com/PostHog/posthog-js/pull/5355) [`e027825`](https://github.com/PostHog/posthog-js/commit/e027825e387902b79e84703ca32ca4afbc0446b8) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Capture the refusal text of OpenAI chat completions, streamed or not, in `$ai_output_choices` instead of an empty output.
  (2026-10-22)

## 8.16.0

### Minor Changes

- [#5360](https://github.com/PostHog/posthog-js/pull/5360) [`26e65ec`](https://github.com/PostHog/posthog-js/commit/26e65ec6abd38b6401d98a531f95733e1402f1d8) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Add datasets, versioned scorers, and resumable offline evaluation uploads.
  (2026-10-22)

### Patch Changes

- [#5121](https://github.com/PostHog/posthog-js/pull/5121) [`0f5d25a`](https://github.com/PostHog/posthog-js/commit/0f5d25a4356e2ac1186958bcb82cd7492e30158f) Thanks [@breken-ai](https://github.com/breken-ai)! - Failed Vercel AI SDK `generateText` calls report the same `$ai_provider` as successful ones.
  (2026-10-22)

## 8.15.2

### Patch Changes

- [#5368](https://github.com/PostHog/posthog-js/pull/5368) [`3e46e4c`](https://github.com/PostHog/posthog-js/commit/3e46e4c90673e0fee73cd74a013afa340011a47c) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - Count Gemini tool-use prompt tokens in the captured input tokens.
  (2026-10-22)

## 8.15.1

### Patch Changes

- [#5375](https://github.com/PostHog/posthog-js/pull/5375) [`def5ab4`](https://github.com/PostHog/posthog-js/commit/def5ab411d75338849ebb9ee0a9d2c1af7e8c8ed) Thanks [@shehjaddev](https://github.com/shehjaddev)! - fix: Capture Anthropic extended thinking blocks as `reasoning` content in captured output, streamed and not, and start time to first token at the first thinking delta.
  (2026-10-22)

## 8.15.0

### Minor Changes

- [#5091](https://github.com/PostHog/posthog-js/pull/5091) [`2192bb1`](https://github.com/PostHog/posthog-js/commit/2192bb1281508a4574c60cfd6fb6bd58ad7245b4) Thanks [@gouveags](https://github.com/gouveags)! - Trace foreground Gemini Interactions API model calls.
  (2026-10-22)

## 8.14.5

### Patch Changes

- [#5357](https://github.com/PostHog/posthog-js/pull/5357) [`b5e99d1`](https://github.com/PostHog/posthog-js/commit/b5e99d17464712412592b0b2de68fe2d57cbbb7c) Thanks [@shehjaddev](https://github.com/shehjaddev)! - fix: Capture Gemini thought summaries (`thinkingConfig.includeThoughts`) as `reasoning` content blocks instead of answer text, in responses, streamed output, replayed input and the ADK plugin.
  (2026-10-22)

## 8.14.4

### Patch Changes

- [#5352](https://github.com/PostHog/posthog-js/pull/5352) [`dd58d50`](https://github.com/PostHog/posthog-js/commit/dd58d504da2b27df36363ecf742191348988fb46) Thanks [@pcbeingused333](https://github.com/pcbeingused333)! - fix: Use the cumulative input and cache token counts from Anthropic's final `message_delta` when streaming with server tools.
  (2026-10-21)

## 8.14.3

### Patch Changes

- [#5251](https://github.com/PostHog/posthog-js/pull/5251) [`717d2fc`](https://github.com/PostHog/posthog-js/commit/717d2fca88abbcffd81ca20839343f7f439ab952) Thanks [@yoarajota](https://github.com/yoarajota)! - Capture Chat Completions responses that contain custom tool calls instead of throwing from the wrapped `create()` call.
  (2026-10-20)

## 8.14.2

### Patch Changes

- [#5155](https://github.com/PostHog/posthog-js/pull/5155) [`a9d29f1`](https://github.com/PostHog/posthog-js/commit/a9d29f1d7500340d02f94769b7a0e635a1fedddc) Thanks [@gouveags](https://github.com/gouveags)! - Normalize AI tool-result capture and redact binary content while preserving existing provider limits.
  (2026-10-19)

## 8.14.1

### Patch Changes

- [#5305](https://github.com/PostHog/posthog-js/pull/5305) [`7319620`](https://github.com/PostHog/posthog-js/commit/73196206fa975dcefb8db023330c7f3629ba52d0) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Widen the supported `@anthropic-ai/sdk` peer range to `>=0.112.3 <0.135.0`, so installs can pick 0.134.0, the first version with OpenTelemetry tracing.
  (2026-10-15)

## 8.14.0

### Minor Changes

- [#5299](https://github.com/PostHog/posthog-js/pull/5299) [`7587be3`](https://github.com/PostHog/posthog-js/commit/7587be3705abcc5db80ee9fa5cd875f6869fbf9c) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Add per-request PostHog context to AI spans through the PostHogSpanProcessor client option.
  (2026-10-14)

## 8.13.7

### Patch Changes

- [#5266](https://github.com/PostHog/posthog-js/pull/5266) [`411d364`](https://github.com/PostHog/posthog-js/commit/411d3646a511e7aea77ca9bc27add1c2a42bdddb) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - `prompts.get()` now makes one request when several callers ask for the same prompt at once, instead of one request per caller. Prompt fetches also time out after 10 seconds instead of hanging on a stalled connection, and `PromptFetchError` is exported so callers can tell a timeout or server error from a missing prompt.
  (2026-10-14)
- Updated dependencies [[`e6598be`](https://github.com/PostHog/posthog-js/commit/e6598be4d3f4c09c47d4c052987fafd33fc3f59e)]:
  - posthog-node@5.56.1

## 8.13.6

### Patch Changes

- [#5286](https://github.com/PostHog/posthog-js/pull/5286) [`4f739c6`](https://github.com/PostHog/posthog-js/commit/4f739c6ee8890798f6f9c8a09499f86f3c7a0c8f) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Widen the supported `@anthropic-ai/sdk` peer range to `>=0.112.3 <0.134.0`.
  (2026-10-13)

## 8.13.5

### Patch Changes

- [#5201](https://github.com/PostHog/posthog-js/pull/5201) [`085ffd8`](https://github.com/PostHog/posthog-js/commit/085ffd8b151160a38627ed20833daf41b524205c) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates:
  - Updated dependency [`@anthropic-ai/sdk@>=0.112.3 <0.129.0` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.112.3) (from `>=0.112.3 <0.126.0`, in `peerDependencies`) (2026-10-06)

## 8.13.4

### Patch Changes

- [#5113](https://github.com/PostHog/posthog-js/pull/5113) [`41f1243`](https://github.com/PostHog/posthog-js/commit/41f1243882210095a5841460a73b76c70708f96d) Thanks [@yoarajota](https://github.com/yoarajota)! - Capture Anthropic streaming tool call arguments when a thinking or server tool block precedes the tool call.
  (2026-09-30)

- [#5056](https://github.com/PostHog/posthog-js/pull/5056) [`9ddb74c`](https://github.com/PostHog/posthog-js/commit/9ddb74c7804e7f850d46c2087ce97e2244c21da9) Thanks [@brandon-julio-t](https://github.com/brandon-julio-t)! - Fix missing cache-read and cache-write token reporting in OpenAI Agents traces.
  (2026-09-30)
- Updated dependencies [[`2d2560a`](https://github.com/PostHog/posthog-js/commit/2d2560abd173fda85888ddcdd5889a612f2cef8c)]:
  - posthog-node@5.55.0

## 8.13.3

### Patch Changes

- [#5088](https://github.com/PostHog/posthog-js/pull/5088) [`882606d`](https://github.com/PostHog/posthog-js/commit/882606dc43831c9683e528f28feb699532d3f7d7) Thanks [@gouveags](https://github.com/gouveags)! - Preserve Gemini tool calls and results in captured generation input
  (2026-09-30)

## 8.13.2

### Patch Changes

- [#5087](https://github.com/PostHog/posthog-js/pull/5087) [`2bce7b2`](https://github.com/PostHog/posthog-js/commit/2bce7b2f448868080d6a3b987df812ca7b20a22f) Thanks [@gouveags](https://github.com/gouveags)! - Preserve Gemini tool call IDs in captured generations.
  (2026-09-24)

## 8.13.1

### Patch Changes

- [#5039](https://github.com/PostHog/posthog-js/pull/5039) [`15914bd`](https://github.com/PostHog/posthog-js/commit/15914bdc04f1b57fb0b992fd1f853dc6c35c3982) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates:
  - Updated dependency [`@anthropic-ai/sdk@>=0.112.3 <0.126.0` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.112.3) (from `>=0.112.3 <0.125.0`, in `peerDependencies`) (2026-09-21)

## 8.13.0

### Minor Changes

- [#5000](https://github.com/PostHog/posthog-js/pull/5000) [`1dfde0e`](https://github.com/PostHog/posthog-js/commit/1dfde0ee8c6edf3380f7326990ffb8010f5d5fae) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - `prompts.getAll()` now works without a label. It fetches the latest version of every prompt in one request and warms the cache for plain `prompts.get(name)` calls. Previously the label was required by the method's type, and the server treats any label value as a filter, so there was no way to batch-fetch unlabeled prompts.
  (2026-09-17)

## 8.12.1

### Patch Changes

- [#4961](https://github.com/PostHog/posthog-js/pull/4961) [`8fb9367`](https://github.com/PostHog/posthog-js/commit/8fb9367d853d6c87cb6eb90eb0f79bbbc64afe88) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - Fix `prompts.getAll` returning an empty result instead of an error on PostHog servers that do not support fetching prompts by label.
  (2026-09-15)

## 8.12.0

### Minor Changes

- [#4824](https://github.com/PostHog/posthog-js/pull/4824) [`7ca1cdc`](https://github.com/PostHog/posthog-js/commit/7ca1cdc327aaae75a2b6181942abb6ddade50214) Thanks [@posthog](https://github.com/apps/posthog)! - Add a Claude Agent SDK integration that captures LLM analytics for `@anthropic-ai/claude-agent-sdk` queries
  (2026-09-15)

## 8.11.2

### Patch Changes

- [#4955](https://github.com/PostHog/posthog-js/pull/4955) [`e88501a`](https://github.com/PostHog/posthog-js/commit/e88501ae76ace417fcb43b20de25bf3015bbce63) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates:
  - Updated dependency [`@anthropic-ai/sdk@>=0.112.3 <0.125.0` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.112.3) (from `>=0.112.3 <0.123.0`, in `peerDependencies`) (2026-09-15)
- Updated dependencies [[`07c1045`](https://github.com/PostHog/posthog-js/commit/07c10451f3068abb164d8036b0731a391574455f)]:
  - @posthog/core@1.54.1
  - posthog-node@5.52.3

## 8.11.1

### Patch Changes

- [#4943](https://github.com/PostHog/posthog-js/pull/4943) [`abf9123`](https://github.com/PostHog/posthog-js/commit/abf91231698de63691f22eeb928709d5c4f78f44) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent tool argument serialization failures from disrupting Vercel tracing and LangChain callbacks.
  (2026-09-14)

## 8.11.0

### Minor Changes

- [#4903](https://github.com/PostHog/posthog-js/pull/4903) [`825d830`](https://github.com/PostHog/posthog-js/commit/825d8301f13a1bc8984458d030853c7799746267) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - `prompts.getAll({ label: 'production' })` fetches every prompt that carries a label in one request and stores them in the prompt cache, so later `get(name, { label })` calls are cache hits. Apps with many prompts no longer need one request per prompt per cache cycle. Against a PostHog server that does not support labels on the prompt list endpoint yet, the call fails with a clear error instead of caching wrong versions.
  (2026-09-10)

## 8.10.4

### Patch Changes

- [#4818](https://github.com/PostHog/posthog-js/pull/4818) [`475743c`](https://github.com/PostHog/posthog-js/commit/475743c0cf2c8c067def69bccf8b5b7c411cdc97) Thanks [@bernatixer](https://github.com/bernatixer)! - fix(ai): only record a service tier the provider actually served. The requested `service_tier` no longer reaches `$ai_model_parameters` from any capture path — OpenAI error paths, the LangChain callback, and Anthropic events (whose `'auto'`/`'standard_only'` request values were previously recorded) — so cost processing cannot price tokens at an unconfirmed tier. The LangChain callback now reads the served tier from the response (message `response_metadata` or `generationInfo`, depending on the adapter), and OpenAI and LangChain generations additionally emit the served tier as the explicit `$ai_service_tier` event property, which cost processing prices from.
  (2026-09-10)

## 8.10.3

### Patch Changes

- [#4775](https://github.com/PostHog/posthog-js/pull/4775) [`2fad74b`](https://github.com/PostHog/posthog-js/commit/2fad74b1caff63d7736026f8e8a3e91319e04dd3) Thanks [@posthog](https://github.com/apps/posthog)! - Hold a stale prompt in the cache for a cooldown after a failed refetch, instead of going back to the network on every `prompts.get()` call. A rate-limited client now stays on cache until the limit clears. On a 429 the cooldown follows the server's `Retry-After` header.
  (2026-09-09)

## 8.10.2

### Patch Changes

- [#4820](https://github.com/PostHog/posthog-js/pull/4820) [`56e0a44`](https://github.com/PostHog/posthog-js/commit/56e0a44f0721d63172bd53394446c6707a6b8765) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates:
  - Updated dependency [`@anthropic-ai/sdk@>=0.112.3 <0.123.0` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.112.3) (from `>=0.112.3 <0.121.0`, in `peerDependencies`) (2026-09-07)
- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829)]:
  - posthog-node@5.51.7
  - @posthog/core@1.50.6

## 8.10.1

### Patch Changes

- [#4736](https://github.com/PostHog/posthog-js/pull/4736) [`c16a7ce`](https://github.com/PostHog/posthog-js/commit/c16a7ce9997a37a48119645d43fddf51384cf9c5) Thanks [@bernatixer](https://github.com/bernatixer)! - Only terminal Responses API statuses become `$ai_stop_reason` (a queued or in-progress background run no longer records a lifecycle state as its stop reason), and the native OpenAI wrapper now names a truncated run by `incomplete_details.reason` (e.g. `max_output_tokens`) instead of the bare `incomplete`, matching the LangChain callback
  (2026-09-03)
- Updated dependencies [[`dbbb58e`](https://github.com/PostHog/posthog-js/commit/dbbb58e286db3762673f71995a8aeea89aa44123)]:
  - @posthog/core@1.50.3

## 8.10.0

### Minor Changes

- [#4687](https://github.com/PostHog/posthog-js/pull/4687) [`657b173`](https://github.com/PostHog/posthog-js/commit/657b17367d9e2e8884f44976fafc5305d8866b33) Thanks [@AhmadHammad21](https://github.com/AhmadHammad21)! - Add a Google ADK (`@google/adk`) observability adapter. `@posthog/ai/adk` exposes `PostHogADKPlugin`, an ADK `BasePlugin` that captures a full `$ai_generation` event (input, output, model, token usage, latency, finish reason, trace id, session id, distinct id and groups) for every model call an ADK agent makes, funnelling through the shared `captureAiGeneration` primitive so PostHog derives cost from the model and tokens.
  (2026-09-02)

## 8.9.3

### Patch Changes

- [#4700](https://github.com/PostHog/posthog-js/pull/4700) [`a105b77`](https://github.com/PostHog/posthog-js/commit/a105b77cf1c61df8e8e4f547f5bbe467893644c3) Thanks [@bernatixer](https://github.com/bernatixer)! - Capture `$ai_stop_reason` from LangChain runs that use the OpenAI Responses API.

  The callback only understood Chat Completions vocabulary (`finish_reason` / `stop_reason`), so Responses API runs, which report `status` and `incomplete_details.reason` instead, never carried a stop reason. The Chat Completions keys keep priority, and `incomplete_details.reason` outranks `status`, so an early stop names its cause (for example `max_output_tokens`) instead of just `incomplete`. (2026-09-01)

- Updated dependencies [[`e87820a`](https://github.com/PostHog/posthog-js/commit/e87820a84d9a402b7db9b1c31c966e8028d0d65a)]:
  - @posthog/core@1.50.1

## 8.9.2

### Patch Changes

- [#4664](https://github.com/PostHog/posthog-js/pull/4664) [`86fe9da`](https://github.com/PostHog/posthog-js/commit/86fe9dab9faf3d8e259d250f914e1cbbaa2a0b17) Thanks [@bernatixer](https://github.com/bernatixer)! - Interrupted or cancelled streams now report the token usage and latency they actually observed, instead of zeros, across the OpenAI, Anthropic, Gemini, Azure and Vercel wrappers. When usage was never reported, token counts and override costs are omitted entirely, so `$ai_input_tokens` can be absent where it was previously always `0`.
  (2026-09-01)

## 8.9.1

### Patch Changes

- [#4698](https://github.com/PostHog/posthog-js/pull/4698) [`5ae5c29`](https://github.com/PostHog/posthog-js/commit/5ae5c2992d0f06dd9416fc453011214e4e36046b) Thanks [@dependabot](https://github.com/apps/dependabot)! - Preserve Anthropic workspace IDs on wrapped provider promises and support `@anthropic-ai/sdk` versions from 0.112.3 through 0.120.x.
  (2026-09-01)
- Updated dependencies [[`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b), [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3), [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a)]:
  - @posthog/core@1.50.0
  - posthog-node@5.51.5

## 8.9.0

### Minor Changes

- [#4556](https://github.com/PostHog/posthog-js/pull/4556) [`a47b232`](https://github.com/PostHog/posthog-js/commit/a47b2326860b986915945d88b6a7689968617740) Thanks [@gouveags](https://github.com/gouveags)! - Add LangChain v1 agent middleware for AI observability.
  (2026-08-27)

### Patch Changes

- Updated dependencies [[`7902e44`](https://github.com/PostHog/posthog-js/commit/7902e445d0a66b93bd4c7febce04cdf8836ea86b), [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524)]:
  - @posthog/core@1.48.12
  - posthog-node@5.51.3

## 8.8.1

### Patch Changes

- [#4609](https://github.com/PostHog/posthog-js/pull/4609) [`da5d0ee`](https://github.com/PostHog/posthog-js/commit/da5d0ee5c948d4038a0d32470db35a3df02d69be) Thanks [@marandaneto](https://github.com/marandaneto)! - Share OpenAI-compatible telemetry reducers across OpenAI and Azure and align Azure usage, tools, stop reason, web search, background output, and sanitization telemetry.
  (2026-08-25)
- Updated dependencies [[`1faeb74`](https://github.com/PostHog/posthog-js/commit/1faeb749974a0c49ad86a6cb68ac4cd5f6414084), [`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74), [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12)]:
  - posthog-node@5.51.2
  - @posthog/core@1.48.11

## 8.8.0

### Minor Changes

- [#4289](https://github.com/PostHog/posthog-js/pull/4289) [`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Public beta `captureAi()` / `captureAiImmediate()`: AI events on a dedicated isolated endpoint with the event UUID returned. New `enableFullAiCapture` option replaces the internal `_useAiLane` / `_enableMultimodalCapture`; wrappers route through the AI endpoint and skip redaction/truncation when set (privacy mode still wins).
  (2026-08-13)

### Patch Changes

- Updated dependencies [[`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f)]:
  - @posthog/core@1.48.0
  - posthog-node@5.49.0

## 8.7.1

### Patch Changes

- [#4473](https://github.com/PostHog/posthog-js/pull/4473) [`9b5922f`](https://github.com/PostHog/posthog-js/commit/9b5922ffcf9f01ae6a0b834ff1cafc2f0ac521a4) Thanks [@fivestarspicy](https://github.com/fivestarspicy)! - fix(gemini): declare Gemini's cache accounting model on generations with cache reads, so ingestion prices cached tokens from `$ai_cache_reporting_exclusive` instead of inferring it from the token counts
  (2026-08-07)

## 8.7.0

### Minor Changes

- [#4319](https://github.com/PostHog/posthog-js/pull/4319) [`4d379bb`](https://github.com/PostHog/posthog-js/commit/4d379bb327ed76cca9c9c9734f72f585c15fb057) Thanks [@kdawgwilk](https://github.com/kdawgwilk)! - Support AI SDK v7 provider peers for OpenTelemetry integrations and reject v7 models passed to the legacy `withTracing` wrapper.
  (2026-08-07)

## 8.6.8

### Patch Changes

- [#4189](https://github.com/PostHog/posthog-js/pull/4189) [`2831de1`](https://github.com/PostHog/posthog-js/commit/2831de1450da3126b6d8f1b6e7b72a7018a9e3bb) Thanks [@Fortiz2305](https://github.com/Fortiz2305)! - Report cache-write tokens for the OpenAI wrapper. OpenAI-compatible providers that follow Anthropic's cache-write convention (e.g. Claude via OpenRouter) return cache-write tokens in the response usage (`prompt_tokens_details.cache_write_tokens` for Chat Completions, `input_tokens_details.cache_write_tokens` for Responses), but the wrapper only surfaced cache reads. It now populates `$ai_cache_creation_input_tokens` across Chat Completions and Responses (streaming, non-streaming, and `parse()`), so ingestion can price the cache-write premium for Claude/Anthropic models instead of under-reporting cost on cache-heavy calls. Completes the cache-aware cost fix started in #4071 (#3615).
  (2026-08-06)

- [#4236](https://github.com/PostHog/posthog-js/pull/4236) [`d36a421`](https://github.com/PostHog/posthog-js/commit/d36a42186ade2c6eae957ae13020fd1af6a4bdcb) Thanks [@gouveags](https://github.com/gouveags)! - Preserve Anthropic cache creation TTL breakdowns in streaming and LangChain generation events.
  (2026-08-06)
- Updated dependencies [[`4751b33`](https://github.com/PostHog/posthog-js/commit/4751b33a0498fa36a9d2e11a98d4ef94ca60c5dc), [`64ba193`](https://github.com/PostHog/posthog-js/commit/64ba19370e4a974596712296c8a7f80ddbcc13b1)]:
  - posthog-node@5.48.1
  - @posthog/core@1.46.9

## 8.6.7

### Patch Changes

- [#4416](https://github.com/PostHog/posthog-js/pull/4416) [`5a585b2`](https://github.com/PostHog/posthog-js/commit/5a585b22541cdec231a1875b3f956221cfc843e7) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Capture the reasoning text of assistant turns replayed in a Vercel AI SDK prompt. The input mapper read a non-existent `reasoning` field instead of the spec's `text`, so `$ai_input` reasoning parts arrived empty for multi-step agentic loops.
  (2026-08-05)

## 8.6.6

### Patch Changes

- [#4365](https://github.com/PostHog/posthog-js/pull/4365) [`63d87d8`](https://github.com/PostHog/posthog-js/commit/63d87d8d970c69d0974f5034590a244c22dfb4bb) Thanks [@marandaneto](https://github.com/marandaneto)! - Track OpenAI and Azure background Responses through their terminal state.
  (2026-08-04)

## 8.6.5

### Patch Changes

- [#4366](https://github.com/PostHog/posthog-js/pull/4366) [`1aa1690`](https://github.com/PostHog/posthog-js/commit/1aa1690974e649170c075cc0d16523cee61ad522) Thanks [@marandaneto](https://github.com/marandaneto)! - Capture failed and incomplete Responses API results correctly.
  (2026-08-04)

- [#4364](https://github.com/PostHog/posthog-js/pull/4364) [`2c6c614`](https://github.com/PostHog/posthog-js/commit/2c6c6145ded013765b418aaa306b70835acdfe2f) Thanks [@marandaneto](https://github.com/marandaneto)! - Redact binary content consistently across AI integrations.
  (2026-08-04)
- Updated dependencies [[`facb4c1`](https://github.com/PostHog/posthog-js/commit/facb4c1e173c0afc6b4c14154a0e65ed239d43f4)]:
  - posthog-node@5.47.9

## 8.6.4

### Patch Changes

- [#4406](https://github.com/PostHog/posthog-js/pull/4406) [`e2e88f6`](https://github.com/PostHog/posthog-js/commit/e2e88f662d38385359d5021bf30d61b119644951) Thanks [@github-actions](https://github.com/apps/github-actions)! - Capture Vercel AI SDK provider error status codes in `$ai_http_status`.
  (2026-08-04)

- [#4360](https://github.com/PostHog/posthog-js/pull/4360) [`98bd34b`](https://github.com/PostHog/posthog-js/commit/98bd34b0589083a2afe6f0dd8b95dcdafffa999d) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve provider SDK promise helpers when instrumenting requests, and accept the full Anthropic and Azure OpenAI client options, including custom fetch, timeout, and retry settings.
  (2026-08-04)

## 8.6.3

### Patch Changes

- [#4361](https://github.com/PostHog/posthog-js/pull/4361) [`0d79b00`](https://github.com/PostHog/posthog-js/commit/0d79b00404f1884ce8c9b17f496dd99d4a81bf40) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve stream cancellation and backpressure while monitoring AI responses.
  (2026-08-04)

- [#4362](https://github.com/PostHog/posthog-js/pull/4362) [`cd4da1b`](https://github.com/PostHog/posthog-js/commit/cd4da1b373967541d1f3be0a73d45eba74f1e69b) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent telemetry failures from affecting provider calls and errors.
  (2026-08-04)

## 8.6.2

### Patch Changes

- [#4370](https://github.com/PostHog/posthog-js/pull/4370) [`ea64094`](https://github.com/PostHog/posthog-js/commit/ea640947085a3d317666223b64fae5adbd75cc54) Thanks [@marandaneto](https://github.com/marandaneto)! - Capture Chat Completions usage from OpenAI Agents spans.
  (2026-08-04)

- [#4368](https://github.com/PostHog/posthog-js/pull/4368) [`45c0559`](https://github.com/PostHog/posthog-js/commit/45c05596566236405a60ed579d60ffe6ae9a891f) Thanks [@marandaneto](https://github.com/marandaneto)! - Remove the undeclared OpenTelemetry core runtime dependency.
  (2026-08-04)

- [#4369](https://github.com/PostHog/posthog-js/pull/4369) [`6e2f33a`](https://github.com/PostHog/posthog-js/commit/6e2f33aea42ee98e3c6bbe0d99bec80a23d788b3) Thanks [@marandaneto](https://github.com/marandaneto)! - Resolve OpenAI Agents APIs through the declared peer dependency.
  (2026-08-04)

- [#4371](https://github.com/PostHog/posthog-js/pull/4371) [`a9a78c0`](https://github.com/PostHog/posthog-js/commit/a9a78c0f2768a2083a439a067002f51f656127cd) Thanks [@marandaneto](https://github.com/marandaneto)! - Support current LangChain message usage and response metadata.
  (2026-08-04)

- [#4363](https://github.com/PostHog/posthog-js/pull/4363) [`821a2c6`](https://github.com/PostHog/posthog-js/commit/821a2c6bc46c61b988f92557f52a0b84afb342a8) Thanks [@marandaneto](https://github.com/marandaneto)! - Safely capture circular and otherwise unknown telemetry values with a shared JSON-safe value converter.
  (2026-08-04)

- [#4367](https://github.com/PostHog/posthog-js/pull/4367) [`5483f25`](https://github.com/PostHog/posthog-js/commit/5483f25f7f8f370089a05240f7fd0045fe1db504) Thanks [@marandaneto](https://github.com/marandaneto)! - Handle Vercel AI stream errors and cancellation exactly once.
  (2026-08-04)
- Updated dependencies [[`d4ffb83`](https://github.com/PostHog/posthog-js/commit/d4ffb83a1bebeb99edc8e9452a674c146c22f033), [`821a2c6`](https://github.com/PostHog/posthog-js/commit/821a2c6bc46c61b988f92557f52a0b84afb342a8)]:
  - posthog-node@5.47.8
  - @posthog/core@1.46.6

## 8.6.1

### Patch Changes

- [#4345](https://github.com/PostHog/posthog-js/pull/4345) [`484c482`](https://github.com/PostHog/posthog-js/commit/484c482975d3d14ae37d6b5e0ef87622683be26c) Thanks [@willwearing](https://github.com/willwearing)! - Treat LangGraph control-flow exceptions (`GraphInterrupt`, `NodeInterrupt`, `ParentCommand`, and other `is_bubble_up` errors) as non-error trace and span completions in the LangChain callback, surfacing pending interrupts as `$ai_output_state` under the `__interrupt__` key.
  (2026-08-03)

## 8.6.0

### Minor Changes

- [#4335](https://github.com/PostHog/posthog-js/pull/4335) [`9a453b9`](https://github.com/PostHog/posthog-js/commit/9a453b9bd52fab2821b4f063f1759bdab78147a3) Thanks [@marco-g-pm](https://github.com/marco-g-pm)! - The OpenAI Agents SDK `groupId` now also maps to `$ai_session_id` on `$ai_trace` and span events, so grouped runs show up as sessions in PostHog AI observability. `$ai_group_id` is still emitted alongside it.
  (2026-07-30)

### Patch Changes

- [#4336](https://github.com/PostHog/posthog-js/pull/4336) [`1eb04c1`](https://github.com/PostHog/posthog-js/commit/1eb04c1c2daa02019c42dd8c5f55476ebdb7c5c6) Thanks [@marco-g-pm](https://github.com/marco-g-pm)! - Fix LangChain spans being named after their class instead of the runnable. LangChain passes `runName` as a bare string, which the name resolver skipped because it only inspected object arguments, so every tool span was captured as `DynamicStructuredTool` rather than the tool's own name.
  (2026-07-30)

## 8.5.0

### Minor Changes

- [#4329](https://github.com/PostHog/posthog-js/pull/4329) [`5baf90a`](https://github.com/PostHog/posthog-js/commit/5baf90a6cacf8a3a31c2702dbdf3c32510b20b2e) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - `Prompts.get()` results now include `config`, the JSON object of model parameters or agent configuration stored with the prompt version in PostHog prompt management (`null` when the version has none). Config is carried through the client-side cache and the stale-cache fallback, and each result gets its own copy so mutating `result.config` cannot pollute later cache hits. The hardcoded `fallback` string has no config, so use defensive access like `(result.config ?? {}).temperature`.
  (2026-07-30)

## 8.4.3

### Patch Changes

- [#4306](https://github.com/PostHog/posthog-js/pull/4306) [`05088ff`](https://github.com/PostHog/posthog-js/commit/05088fffbaaaf47b1d777c27c4cec641ff509351) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(ai): prefer the OpenAI `service_tier` reported by the response for accurate cost attribution
  (2026-07-29)

## 8.4.2

### Patch Changes

- [#4072](https://github.com/PostHog/posthog-js/pull/4072) [`0369b09`](https://github.com/PostHog/posthog-js/commit/0369b09f1f8004ed6161c4bd24d05e2565f88900) Thanks [@nandinitiw](https://github.com/nandinitiw)! - fix(ai): capture OpenAI `service_tier` in `$ai_model_parameters` so PostHog can correctly attribute costs for flex and priority tier requests
  (2026-07-29)

## 8.4.1

### Patch Changes

- [#4196](https://github.com/PostHog/posthog-js/pull/4196) [`b96a066`](https://github.com/PostHog/posthog-js/commit/b96a0664ad7bf237653f2fcca152739a63253f2c) Thanks [@reclaim-admin](https://github.com/reclaim-admin)! - Redact base64 content from LangChain trace and span input and output state.
  (2026-07-28)

## 8.4.0

### Minor Changes

- [#4163](https://github.com/PostHog/posthog-js/pull/4163) [`45f5488`](https://github.com/PostHog/posthog-js/commit/45f54889a5e51b537cd3d8dda65d81ad9b81667a) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - feat(ai): add a `label` option to `Prompts.get()` to fetch the prompt version a label (e.g. `production`) currently points to. Labeled fetches are cached separately, results carry the resolved `label`, and a warning is logged when the server does not resolve the requested label (older PostHog versions ignore the parameter and return the latest version).
  (2026-07-17)

## 8.3.1

### Patch Changes

- [#4071](https://github.com/PostHog/posthog-js/pull/4071) [`182434f`](https://github.com/PostHog/posthog-js/commit/182434fd4db9ba8bb93b86e515be874afa9d975a) Thanks [@DerGeraetK](https://github.com/DerGeraetK)! - fix(ai): declare `$ai_cache_reporting_exclusive: false` on OpenAI wrapper events so ingestion no longer double-bills cached input tokens for Claude models served through OpenAI-compatible hosts (e.g. OpenRouter). The flag stays unset when callers pass their own input or cache token counts through `posthogProperties`, so existing passthrough workarounds keep reporting correctly.
  (2026-07-16)

## 8.3.0

### Minor Changes

- [#4084](https://github.com/PostHog/posthog-js/pull/4084) [`f4b453a`](https://github.com/PostHog/posthog-js/commit/f4b453ac477212816f3cc3df681d5de7494bd70e) Thanks [@marandaneto](https://github.com/marandaneto)! - Add optional error callback support to the OpenAI Agents tracing processor.
  (2026-07-07)

## 8.2.3

### Patch Changes

- [#4076](https://github.com/PostHog/posthog-js/pull/4076) [`68640de`](https://github.com/PostHog/posthog-js/commit/68640de9d7020b996489dd0ce582334f22c4bee5) Thanks [@bamtheboozle](https://github.com/bamtheboozle)! - fix: prevent unhandled promise rejection from crashing the host process when a streamed provider response errors mid-flight (OpenAI, Azure OpenAI, Anthropic wrappers)
  (2026-07-06)

## 8.2.2

### Patch Changes

- [#3966](https://github.com/PostHog/posthog-js/pull/3966) [`a277530`](https://github.com/PostHog/posthog-js/commit/a27753096392d34b6e359533198232e355c267b7) Thanks [@marandaneto](https://github.com/marandaneto)! - Skip capturing pending OpenAI background Responses without token usage.
  (2026-06-25)

## 8.2.1

### Patch Changes

- [#3754](https://github.com/PostHog/posthog-js/pull/3754) [`d8419d4`](https://github.com/PostHog/posthog-js/commit/d8419d4981a6fe9411a116b1545d12020ee920f7) Thanks [@archievi](https://github.com/archievi)! - Wrap the Azure OpenAI `responses` API in `PostHogAzureOpenAI` so `responses.create` calls are tracked, matching the non-Azure `PostHogOpenAI` client.
  (2026-06-16)
- Updated dependencies [[`b3ec845`](https://github.com/PostHog/posthog-js/commit/b3ec8453d3678bd7ab6737b25bae003e61117ef9), [`a0553b3`](https://github.com/PostHog/posthog-js/commit/a0553b305679f995e244cad7498c7521cb4c849d), [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e)]:
  - @posthog/core@1.33.0
  - posthog-node@5.38.0

## 8.2.0

### Minor Changes

- [#3793](https://github.com/PostHog/posthog-js/pull/3793) [`b477c02`](https://github.com/PostHog/posthog-js/commit/b477c0281f3a7e1ad507ae44645914dac73967ea) Thanks [@richardsolomou](https://github.com/richardsolomou)! - feat: warn when a `base_url` points at the PostHog AI Gateway. The gateway emits its own `$ai_generation`, so routing through it double-captures (and, for billable products, double-bills) every call. Detection covers the provider wrappers (OpenAI, Azure, Anthropic, Gemini, Vercel), LangChain, OpenAI Agents, direct `captureAiGeneration` callers, and the OTel exporter/processor (via the span's `server.address` / `url.full`). The warning logs on every routed call; the event is left untouched, since it carries data the gateway never sees (groups, custom properties, trace hierarchy).
  (2026-06-11)

## 8.1.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.3
  - posthog-node@5.36.17

## 8.1.10

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2
  - posthog-node@5.36.16

## 8.1.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.1
  - posthog-node@5.36.15

## 8.1.8

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - @posthog/core@1.32.0
  - posthog-node@5.36.14

## 8.1.7

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.4
  - posthog-node@5.36.13

## 8.1.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.3
  - posthog-node@5.36.12

## 8.1.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.2
  - posthog-node@5.36.11

## 8.1.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.1
  - posthog-node@5.36.10

## 8.1.3

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - @posthog/core@1.31.0
  - posthog-node@5.36.9

## 8.1.2

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.14
  - posthog-node@5.36.8

## 8.1.1

### Patch Changes

- [#3748](https://github.com/PostHog/posthog-js/pull/3748) [`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce duplicate internal code found by dry4ts.
  (2026-06-09)
- Updated dependencies [[`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6)]:
  - posthog-node@5.36.7
  - @posthog/core@1.30.13

## 8.1.0

### Minor Changes

- [#3751](https://github.com/PostHog/posthog-js/pull/3751) [`9140a67`](https://github.com/PostHog/posthog-js/commit/9140a67d180c6dc2e0f20a9bf2fb006a14d14cd5) Thanks [@richardsolomou](https://github.com/richardsolomou)! - feat: populate `$ai_base_url` on the Vercel and OpenAI Agents instrumentation paths so gateway-routed `$ai_generation` events can be deduped on ingestion. The Vercel middleware recovers the base URL from the provider's internal `config` (`config.baseURL`, or the `config.url({ path })` closure used by `@ai-sdk/openai` / `openai-compatible`) instead of hardcoding an empty string. The OpenAI Agents processor emits it from `model_config.base_url` when the SDK exposes it (best-effort; the SDK omits it for Responses calls and for chat calls with model settings).
  (2026-06-09)

## 8.0.1

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.12
  - posthog-node@5.36.6

## 8.0.0

### Major Changes

- [#3771](https://github.com/PostHog/posthog-js/pull/3771) [`227c9b0`](https://github.com/PostHog/posthog-js/commit/227c9b03c19dcb93d9a15abb1ee6b9523d366767) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Major release: move provider SDKs to optional peer dependencies and clean up staged deprecations.

  **Optional peer dependencies (#3610):** `openai`, `@anthropic-ai/sdk`, `@google/genai`, and `@langchain/core` are now optional peer dependencies, and the unused `langchain` dependency is dropped — you only install the SDK for the integration you use. Integration clients are no longer exported from the package root; import them from their subpaths:

  ```diff
  - import { OpenAI } from '@posthog/ai'
  + import { OpenAI } from '@posthog/ai/openai'        // npm install openai
  - import { AzureOpenAI } from '@posthog/ai'
  + import { AzureOpenAI } from '@posthog/ai/openai'   // npm install openai
  - import { Anthropic } from '@posthog/ai'
  + import { Anthropic } from '@posthog/ai/anthropic'  // npm install @anthropic-ai/sdk
  - import { GoogleGenAI } from '@posthog/ai'
  + import { GoogleGenAI } from '@posthog/ai/gemini'   // npm install @google/genai
  - import { LangChainCallbackHandler } from '@posthog/ai'
  + import { LangChainCallbackHandler } from '@posthog/ai/langchain'  // npm install @langchain/core
  ```

  `withTracing` (Vercel AI SDK) and `captureAiGeneration` remain exported from the package root and need no provider SDK.

  **Removed deprecations:**
  - `Prompts.get()` now always returns a `PromptResult` object (`{ source, prompt, name, version }`) — the plain-string return and the `withMetadata` option are gone. Read the template from `result.prompt`:

    ```diff
    - const template = await prompts.get('my-prompt')
    - const compiled = prompts.compile(template, vars)
    + const result = await prompts.get('my-prompt')
    + const compiled = prompts.compile(result.prompt, vars)
    ```

  - `PostHogTraceExporter` and `PostHogSpanProcessor` no longer accept the deprecated `apiKey` option — use `projectToken`:

    ````diff
    - new PostHogTraceExporter({ apiKey: 'phc_...' })
    + new PostHogTraceExporter({ projectToken: 'phc_...' })
    - new PostHogSpanProcessor({ apiKey: 'phc_...' })
    + new PostHogSpanProcessor({ projectToken: 'phc_...' })
    ``` (2026-06-08)
    ````

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.11
  - posthog-node@5.36.5

## 7.21.0

### Minor Changes

- [#3762](https://github.com/PostHog/posthog-js/pull/3762) [`a6234bd`](https://github.com/PostHog/posthog-js/commit/a6234bd8dc70d5ad14368337c6a3ba748cef0198) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Redact base64/binary multimodal content from AI spans in the OTel `PostHogSpanProcessor` and `PostHogTraceExporter` before export, matching the redaction already applied by the direct provider wrappers. Content is redacted by value (data URLs and large base64 blobs) across span attributes and span events, so it works regardless of which GenAI semantic convention produced the span.
  (2026-06-08)

## 7.20.14

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.10
  - posthog-node@5.36.4

## 7.20.13

### Patch Changes

- [#3624](https://github.com/PostHog/posthog-js/pull/3624) [`be7c3c7`](https://github.com/PostHog/posthog-js/commit/be7c3c788ac149fe7f026e03532c8dcabcd2c298) Thanks [@pntech20](https://github.com/pntech20)! - Preserve OpenAI APIPromise response helpers on instrumented OpenAI wrapper calls.
  (2026-06-05)

## 7.20.12

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.9
  - posthog-node@5.36.3

## 7.20.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.8
  - posthog-node@5.36.2

## 7.20.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.7
  - posthog-node@5.36.1

## 7.20.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.6
  - posthog-node@5.35.15

## 7.20.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.5
  - posthog-node@5.35.14

## 7.20.7

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.4
  - posthog-node@5.35.13

## 7.20.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.3
  - posthog-node@5.35.12

## 7.20.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.2
  - posthog-node@5.35.11

## 7.20.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.1
  - posthog-node@5.35.10

## 7.20.3

### Patch Changes

- [#3703](https://github.com/PostHog/posthog-js/pull/3703) [`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45) Thanks [@marandaneto](https://github.com/marandaneto)! - Disable/no-op initialization paths instead of throwing or sending requests when PostHog project tokens are missing or blank.
  (2026-06-01)
- Updated dependencies [[`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45), [`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - posthog-node@5.35.9
  - @posthog/core@1.30.0

## 7.20.2

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.15
  - posthog-node@5.35.8

## 7.20.1

### Patch Changes

- Updated dependencies [[`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - @posthog/core@1.29.14
  - posthog-node@5.35.7

## 7.20.0

### Minor Changes

- [#3306](https://github.com/PostHog/posthog-js/pull/3306) [`1a2f8a8`](https://github.com/PostHog/posthog-js/commit/1a2f8a88ae6ea30cbbc6456d72fae0dca59efbff) Thanks [@johnsykim](https://github.com/johnsykim)! - Add `$ai_completion_id` and `$ai_provider_metadata` to `$ai_generation` events for the OpenAI and Azure OpenAI wrappers. `$ai_completion_id` is the provider's response ID (e.g. `chatcmpl-…` / `resp_…`); `$ai_provider_metadata` carries OpenAI-specific fields (`system_fingerprint`, `request_id`). Together they enable correlating PostHog events with OpenAI's Logs dashboard (`platform.openai.com/logs/{completion_id}`). The same options (`completionId`, `providerMetadata`) are now accepted by the public `captureAiGeneration` primitive so other provider wrappers can follow the same pattern.
  (2026-05-29)

## 7.19.7

### Patch Changes

- Updated dependencies [[`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874)]:
  - @posthog/core@1.29.13
  - posthog-node@5.35.6

## 7.19.6

### Patch Changes

- [#3668](https://github.com/PostHog/posthog-js/pull/3668) [`7c80b2e`](https://github.com/PostHog/posthog-js/commit/7c80b2efbfd61936c1786cdd69d917e4ed657dea) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Expose `projectToken` in addition to `apiKey` for `PostHogTraceExporter`

  We're moving towards a place where we're calling this `projectToken` everywhere. Let's release this as a patch version because it's a tiny change and we still support the old usage. This might be dropped in the next packages/ai major version. (2026-05-28)

## 7.19.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.12
  - posthog-node@5.35.5

## 7.19.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.11
  - posthog-node@5.35.4

## 7.19.3

### Patch Changes

- Updated dependencies [[`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2)]:
  - @posthog/core@1.29.10
  - posthog-node@5.35.3

## 7.19.2

### Patch Changes

- Updated dependencies [[`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda)]:
  - @posthog/core@1.29.9
  - posthog-node@5.35.1

## 7.19.1

### Patch Changes

- Updated dependencies [[`18ea8b5`](https://github.com/PostHog/posthog-js/commit/18ea8b53f608607075c93bc18b29be8dfd41eb3f)]:
  - posthog-node@5.35.0
  - @posthog/core@1.29.8

## 7.19.0

### Minor Changes

- [#3605](https://github.com/PostHog/posthog-js/pull/3605) [`82fa498`](https://github.com/PostHog/posthog-js/commit/82fa498f4129e84030105c60724fc85591505004) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Improved error serialization to capture cause, message and stack
  (2026-05-21)

## 7.18.12

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.7
  - posthog-node@5.34.9

## 7.18.11

### Patch Changes

- Updated dependencies [[`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587)]:
  - @posthog/core@1.29.6
  - posthog-node@5.34.7

## 7.18.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.5
  - posthog-node@5.34.5

## 7.18.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.4
  - posthog-node@5.34.4

## 7.18.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.3
  - posthog-node@5.34.3

## 7.18.7

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.2
  - posthog-node@5.34.2

## 7.18.6

### Patch Changes

- Updated dependencies [[`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8)]:
  - @posthog/core@1.29.1
  - posthog-node@5.34.1

## 7.18.5

### Patch Changes

- Updated dependencies [[`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422)]:
  - @posthog/core@1.29.0
  - posthog-node@5.34.0

## 7.18.4

### Patch Changes

- Updated dependencies [[`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77)]:
  - @posthog/core@1.28.7
  - posthog-node@5.33.7

## 7.18.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.6
  - posthog-node@5.33.6

## 7.18.2

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.5
  - posthog-node@5.33.5

## 7.18.1

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.4
  - posthog-node@5.33.4

## 7.18.0

### Minor Changes

- [#3539](https://github.com/PostHog/posthog-js/pull/3539) [`6b23fd3`](https://github.com/PostHog/posthog-js/commit/6b23fd39d0c6458be72c861fa704bc7b8ec3bc23) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Added a new generic binary payload sanitizer to catch more edge cases
  (2026-05-07)

## 7.17.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.3
  - posthog-node@5.33.3

## 7.17.4

### Patch Changes

- Updated dependencies [[`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f), [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1)]:
  - @posthog/core@1.28.2
  - posthog-node@5.33.2

## 7.17.3

### Patch Changes

- Updated dependencies [[`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6)]:
  - @posthog/core@1.28.1
  - posthog-node@5.33.1

## 7.17.2

### Patch Changes

- Updated dependencies [[`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c), [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd)]:
  - @posthog/core@1.28.0
  - posthog-node@5.32.1

## 7.17.1

### Patch Changes

- [#3507](https://github.com/PostHog/posthog-js/pull/3507) [`38e85c9`](https://github.com/PostHog/posthog-js/commit/38e85c9eaa4dc633c612334e842df5cb41ecbfd8) Thanks [@richardsolomou](https://github.com/richardsolomou)! - perf(vercel): drop O(N²) prompt trim and reuse TextEncoder/TextDecoder in `mapVercelPrompt`/`truncate` so long conversations no longer block the main thread for hundreds of milliseconds in `withTracing`'s stream flush
  (2026-04-30)

## 7.17.0

### Minor Changes

- [#3499](https://github.com/PostHog/posthog-js/pull/3499) [`0601162`](https://github.com/PostHog/posthog-js/commit/06011623a5d0c98d23c80a5cc2b15e0968769128) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Add `captureAiGeneration`, a generic primitive for emitting `$ai_generation` events from LLM calls that don't go through one of the wrapped clients (Cloudflare Workers AI, TanStack AI, custom HTTP, etc.). All built-in wrappers (`withTracing`, `OpenAI`, `Anthropic`, `GoogleGenAI`) now funnel through the same primitive, so external events are indistinguishable from SDK-wrapped ones.
  (2026-04-30)

## 7.16.15

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.9
  - posthog-node@5.30.8

## 7.16.14

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.8
  - posthog-node@5.30.7

## 7.16.13

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.7
  - posthog-node@5.30.6

## 7.16.12

### Patch Changes

- [#3487](https://github.com/PostHog/posthog-js/pull/3487) [`09b4b3d`](https://github.com/PostHog/posthog-js/commit/09b4b3d7eced37b3297e21f6d5d145cdf121fa2d) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Widen the `@opentelemetry/exporter-trace-otlp-http` peer dependency range from `^0.200.0` (which only matched `0.200.x`) to `>=0.200.0 <1.0.0`, so newer 0.x releases brought in by other OpenTelemetry-aware packages no longer trigger ERESOLVE failures or require `--legacy-peer-deps`.
  (2026-04-27)

## 7.16.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.6
  - posthog-node@5.30.5

## 7.16.10

### Patch Changes

- Updated dependencies [[`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a)]:
  - @posthog/core@1.27.5
  - posthog-node@5.30.4

## 7.16.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.4
  - posthog-node@5.30.3

## 7.16.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.3
  - posthog-node@5.30.2

## 7.16.7

### Patch Changes

- Updated dependencies [[`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b)]:
  - @posthog/core@1.27.2
  - posthog-node@5.30.1

## 7.16.6

### Patch Changes

- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - @posthog/core@1.27.1
  - posthog-node@5.29.7

## 7.16.5

### Patch Changes

- Updated dependencies [[`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de)]:
  - @posthog/core@1.27.0
  - posthog-node@5.29.6

## 7.16.4

### Patch Changes

- Updated dependencies [[`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246)]:
  - @posthog/core@1.26.0
  - posthog-node@5.29.5

## 7.16.3

### Patch Changes

- [#3433](https://github.com/PostHog/posthog-js/pull/3433) [`6e7d4ce`](https://github.com/PostHog/posthog-js/commit/6e7d4cebb633f1bf8aed0f3548fe2927b9093be5) Thanks [@richardsolomou](https://github.com/richardsolomou)! - fix(ai): adjust V3 cache tokens for Claude on any host (including Bedrock)
  (2026-04-22)

## 7.16.2

### Patch Changes

- [#3431](https://github.com/PostHog/posthog-js/pull/3431) [`ea2cc33`](https://github.com/PostHog/posthog-js/commit/ea2cc33ec7d39406302e6c0334e530637b258cbd) Thanks [@richardsolomou](https://github.com/richardsolomou)! - fix(ai): read tool-call input field in vercel non-streaming output
  (2026-04-21)

## 7.16.1

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)
- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/core@1.25.3
  - posthog-node@5.29.3

## 7.16.0

### Minor Changes

- [#3387](https://github.com/PostHog/posthog-js/pull/3387) [`7ea6e26`](https://github.com/PostHog/posthog-js/commit/7ea6e26e7f89ea0a0eaf061a279541449219ca61) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - `Prompts.get()` now accepts `{ withMetadata: true }` and returns a `PromptResult` object containing `source` (`api`, `cache`, `stale_cache`, or `code_fallback`), `name`, and `version` alongside the prompt text. The previous plain-string return is deprecated and will be removed in a future major version.
  (2026-04-15)

## 7.15.0

### Minor Changes

- [#3358](https://github.com/PostHog/posthog-js/pull/3358) [`85d3bd1`](https://github.com/PostHog/posthog-js/commit/85d3bd134dce1ae7b9287b73f2311c938bb42761) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Add `PostHogSpanProcessor` as a self-contained OpenTelemetry `SpanProcessor` that handles batching and export internally. Both `PostHogSpanProcessor` and `PostHogTraceExporter` now automatically filter to AI-related spans only (`gen_ai.*`, `llm.*`, `ai.*`, `traceloop.*`).
  (2026-04-14)

- [#3377](https://github.com/PostHog/posthog-js/pull/3377) [`b90b54e`](https://github.com/PostHog/posthog-js/commit/b90b54e222ea27e7ba8113e617c5f1a924a2fc7a) Thanks [@andrewm4894](https://github.com/andrewm4894)! - Add OpenAI Agents SDK tracing support via `@posthog/ai/openai-agents`. Implements `PostHogTracingProcessor` that captures agent traces, spans, and LLM generations as PostHog LLM analytics events. Supports all span types including generation, response, function/tool, agent, handoff, guardrail, custom, audio, and MCP.
  (2026-04-14)

## 7.14.0

### Minor Changes

- [#3368](https://github.com/PostHog/posthog-js/pull/3368) [`c1f2c32`](https://github.com/PostHog/posthog-js/commit/c1f2c32218dabefde1b3c9ea2e272dbe9b117e28) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Add `$ai_stop_reason` property capturing the LLM's reason for stopping generation across all providers
  (2026-04-10)

- [#3369](https://github.com/PostHog/posthog-js/pull/3369) [`cf69f96`](https://github.com/PostHog/posthog-js/commit/cf69f96a75ce3831a948cd5cc7173830085c5e45) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Add Gemini `embedContent` tracking support
  (2026-04-10)

## 7.13.2

### Patch Changes

- Updated dependencies [[`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56)]:
  - @posthog/core@1.25.2
  - posthog-node@5.29.2

## 7.13.1

### Patch Changes

- Updated dependencies [[`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed)]:
  - @posthog/core@1.25.1
  - posthog-node@5.29.1

## 7.13.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

### Patch Changes

- Updated dependencies [[`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11)]:
  - @posthog/core@1.25.0
  - posthog-node@5.29.0

## 7.12.8

### Patch Changes

- Updated dependencies [[`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5)]:
  - @posthog/core@1.24.6
  - posthog-node@5.28.11

## 7.12.7

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371)]:
  - @posthog/core@1.24.5
  - posthog-node@5.28.10

## 7.12.6

### Patch Changes

- [#3299](https://github.com/PostHog/posthog-js/pull/3299) [`4561c25`](https://github.com/PostHog/posthog-js/commit/4561c250dee55e5d045692cd4ea77c15da02b9f5) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Remove PostHogTraceExporter from the main entry point to avoid crashing when @opentelemetry/exporter-trace-otlp-http is not installed. Use `@posthog/ai/otel` to import it instead.
  (2026-03-31)

## 7.12.5

### Patch Changes

- Updated dependencies [[`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - @posthog/core@1.24.4
  - posthog-node@5.28.9

## 7.12.4

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3
  - posthog-node@5.28.8

## 7.12.3

### Patch Changes

- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40)]:
  - @posthog/core@1.24.2
  - posthog-node@5.28.7

## 7.12.2

### Patch Changes

- [#3264](https://github.com/PostHog/posthog-js/pull/3264) [`d5b84c4`](https://github.com/PostHog/posthog-js/commit/d5b84c44848066f8005ce5462349e5ca46715b24) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Fix crash in Vercel AI middleware when model returns only tool calls with no text content
  (2026-03-20)
- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1
  - posthog-node@5.28.5

## 7.12.1

### Patch Changes

- Updated dependencies [[`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - @posthog/core@1.24.0
  - posthog-node@5.28.4

## 7.12.0

### Minor Changes

- [#3232](https://github.com/PostHog/posthog-js/pull/3232) [`476a823`](https://github.com/PostHog/posthog-js/commit/476a82369b61dcb21f204509d917e64a51736a19) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Replace otel client-side span mapping with PostHogTraceExporter. PostHog now converts gen_ai.\* spans into $ai_generation events server-side, so the client-side mapper pipeline (PostHogSpanProcessor, captureSpan, aiSdkSpanMapper) has been replaced with a simple OTLPTraceExporter wrapper.
  (2026-03-18)

### Patch Changes

- Updated dependencies [[`697e423`](https://github.com/PostHog/posthog-js/commit/697e4237ca945caa33b26f35872951ad0e7530d4)]:
  - posthog-node@5.28.3

## 7.11.2

### Patch Changes

- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4
  - posthog-node@5.28.2

## 7.11.1

### Patch Changes

- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3
  - posthog-node@5.28.1

## 7.11.0

### Minor Changes

- [#3210](https://github.com/PostHog/posthog-js/pull/3210) [`2d9eb60`](https://github.com/PostHog/posthog-js/commit/2d9eb60f6e85aba5abb08d86fc74531b85fefe70) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Add version-specific `Prompts.clearCache(name, version)` support and switch prompt caching to structured name/version entries instead of string-encoded cache keys.
  (2026-03-09)

## 7.10.0

### Minor Changes

- [#3206](https://github.com/PostHog/posthog-js/pull/3206) [`43a81c5`](https://github.com/PostHog/posthog-js/commit/43a81c52e50230c63e69070fd370bf52c0d32457) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Add version-aware prompt fetching to the Prompts SDK so callers can request a specific published prompt version without colliding with the latest prompt cache entry.
  (2026-03-09)

## 7.9.5

### Patch Changes

- [#3194](https://github.com/PostHog/posthog-js/pull/3194) [`eccec25`](https://github.com/PostHog/posthog-js/commit/eccec25c613387d7fbf44cd4eae2de9a9b630e39) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Sanitize inline base64 video_url's in chat completions calls, which is supported by OpenRouter for video understanding models
  (2026-03-03)

## 7.9.4

### Patch Changes

- [#3180](https://github.com/PostHog/posthog-js/pull/3180) [`42b4223`](https://github.com/PostHog/posthog-js/commit/42b4223a89e4e1a1e14cdda83773117033870579) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@google/genai@^1.43.0` ↗︎](https://www.npmjs.com/package/@google/genai/v/1.43.0) (from `^1.42.0`, in `dependencies`) - Updated dependency [`@langchain/core@^1.1.29` ↗︎](https://www.npmjs.com/package/@langchain/core/v/1.1.29) (from `^1.1.27`, in `dependencies`) - Updated dependency [`langchain@^1.2.28` ↗︎](https://www.npmjs.com/package/langchain/v/1.2.28) (from `^1.2.25`, in `dependencies`) - Updated dependency [`openai@^6.25.0` ↗︎](https://www.npmjs.com/package/openai/v/6.25.0) (from `^6.22.0`, in `dependencies`) (2026-03-02)
- Updated dependencies [[`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347)]:
  - @posthog/core@1.23.2
  - posthog-node@5.26.2

## 7.9.3

### Patch Changes

- [#3147](https://github.com/PostHog/posthog-js/pull/3147) [`b98aa23`](https://github.com/PostHog/posthog-js/commit/b98aa2386d7abc89fba46cbc86f121e331415a92) Thanks [@andrewm4894](https://github.com/andrewm4894)! - Add `$ai_tokens_source` property ("sdk" or "passthrough") to all `$ai_generation` events to detect when token values are externally overridden via `posthogProperties`
  (2026-02-25)
- Updated dependencies [[`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd), [`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd)]:
  - posthog-node@5.26.0

## 7.9.2

### Patch Changes

- [#3137](https://github.com/PostHog/posthog-js/pull/3137) [`7d92690`](https://github.com/PostHog/posthog-js/commit/7d926905db1be3072518c654ccec75554b0bbc8b) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@langchain/core@^1.1.27` ↗︎](https://www.npmjs.com/package/@langchain/core/v/1.1.27) (from `^1.1.17`, in `dependencies`) (2026-02-24)

## 7.9.1

### Patch Changes

- [#3133](https://github.com/PostHog/posthog-js/pull/3133) [`9138eec`](https://github.com/PostHog/posthog-js/commit/9138eec407fed080050961db12e8d22d5ec24d63) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@anthropic-ai/sdk@^0.78.0` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.78.0) (from `^0.74.0`, in `dependencies`) - Updated dependency [`@google/genai@^1.42.0` ↗︎](https://www.npmjs.com/package/@google/genai/v/1.42.0) (from `^1.40.0`, in `dependencies`) - Updated dependency [`langchain@^1.2.25` ↗︎](https://www.npmjs.com/package/langchain/v/1.2.25) (from `^1.2.3`, in `dependencies`) - Updated dependency [`openai@^6.22.0` ↗︎](https://www.npmjs.com/package/openai/v/6.22.0) (from `^6.17.0`, in `dependencies`) (2026-02-23)

## 7.9.0

### Minor Changes

- [#3103](https://github.com/PostHog/posthog-js/pull/3103) [`526520a`](https://github.com/PostHog/posthog-js/commit/526520a6f1b09bdc847e3156807e11be0fdf052d) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Added AI SDK OTEL span processing pipeline
  (2026-02-18)

## 7.8.13

### Patch Changes

- Updated dependencies [[`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971)]:
  - @posthog/core@1.23.1
  - posthog-node@5.24.17

## 7.8.12

### Patch Changes

- [#3102](https://github.com/PostHog/posthog-js/pull/3102) [`f505865`](https://github.com/PostHog/posthog-js/commit/f505865d6000228458f5cb2d63296c228f4d0cd6) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Bind prompt fetches to both credentials by requiring `projectApiKey` and adding `token=<projectApiKey>` to prompt API reads.
  (2026-02-17)
- Updated dependencies [[`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338)]:
  - @posthog/core@1.23.0
  - posthog-node@5.24.16

## 7.8.11

### Patch Changes

- [#3083](https://github.com/PostHog/posthog-js/pull/3083) [`3cff372`](https://github.com/PostHog/posthog-js/commit/3cff372a08138d3a6e36f1e354239e68bf52501c) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Remove static Buffer imports for edge runtime compatibility
  (2026-02-12)

## 7.8.10

### Patch Changes

- [#3075](https://github.com/PostHog/posthog-js/pull/3075) [`72b2bc7`](https://github.com/PostHog/posthog-js/commit/72b2bc7c1f98dd63b24ac056dcda098b78950652) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@anthropic-ai/sdk@^0.74.0` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.74.0) (from `^0.72.1`, in `dependencies`) (2026-02-11)

## 7.8.9

### Patch Changes

- [#3069](https://github.com/PostHog/posthog-js/pull/3069) [`c81ee34`](https://github.com/PostHog/posthog-js/commit/c81ee34096a780b13e97a862197d4a6fdedb749a) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@google/genai@^1.40.0` ↗︎](https://www.npmjs.com/package/@google/genai/v/1.40.0) (from `^1.38.0`, in `dependencies`) (2026-02-10)
- Updated dependencies [[`0acf16f`](https://github.com/PostHog/posthog-js/commit/0acf16fcbf8c32d5f28b86b6fa200271ad0b647e)]:
  - @posthog/core@1.22.0
  - posthog-node@5.24.15

## 7.8.8

### Patch Changes

- Updated dependencies [[`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d)]:
  - @posthog/core@1.21.0
  - posthog-node@5.24.14

## 7.8.7

### Patch Changes

- Updated dependencies [[`e055f9a`](https://github.com/PostHog/posthog-js/commit/e055f9a344d7c11309c56444383f79df335a5c51)]:
  - @posthog/core@1.20.2
  - posthog-node@5.24.12

## 7.8.6

### Patch Changes

- Updated dependencies [[`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556)]:
  - @posthog/core@1.20.1
  - posthog-node@5.24.11

## 7.8.5

### Patch Changes

- [#3021](https://github.com/PostHog/posthog-js/pull/3021) [`e7ceae5`](https://github.com/PostHog/posthog-js/commit/e7ceae5b5a3a95df84519d99014d587f1d86fd5c) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - fix(llma): small prompt management fixes
  (2026-02-04)

- [#3030](https://github.com/PostHog/posthog-js/pull/3030) [`98d6274`](https://github.com/PostHog/posthog-js/commit/98d6274a1da337560b2acf4f62eeefba1f8e5fd4) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Changes prompts default URL.
  (2026-02-04)
- Updated dependencies [[`bb62809`](https://github.com/PostHog/posthog-js/commit/bb62809917845685ae7e2e6d5adad6be5528356e)]:
  - @posthog/core@1.20.0
  - posthog-node@5.24.10

## 7.8.4

### Patch Changes

- Updated dependencies [[`c99e5fe`](https://github.com/PostHog/posthog-js/commit/c99e5feb043870357c8f722eb52542327c3f472b)]:
  - @posthog/core@1.19.0
  - posthog-node@5.24.9

## 7.8.3

### Patch Changes

- [#3008](https://github.com/PostHog/posthog-js/pull/3008) [`26adbc8`](https://github.com/PostHog/posthog-js/commit/26adbc8bc9271090cbed667cf81c24c1639b4a1f) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@anthropic-ai/sdk@^0.72.1` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.72.1) (from `^0.71.2`, in `dependencies`) - Updated dependency [`openai@^6.17.0` ↗︎](https://www.npmjs.com/package/openai/v/6.17.0) (from `^6.16.0`, in `dependencies`) (2026-02-03)
- Updated dependencies [[`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a)]:
  - @posthog/core@1.18.0
  - posthog-node@5.24.8

## 7.8.2

### Patch Changes

- Updated dependencies [[`727536c`](https://github.com/PostHog/posthog-js/commit/727536cf5f1ab5a8d21fa9d4e2e6b13efc851fca)]:
  - @posthog/core@1.17.0
  - posthog-node@5.24.7

## 7.8.1

### Patch Changes

- Updated dependencies [[`cbe84c1`](https://github.com/PostHog/posthog-js/commit/cbe84c1ea8b6dd398569ed401139e9698e08fd64)]:
  - @posthog/core@1.16.0
  - posthog-node@5.24.6

## 7.8.0

### Minor Changes

- [#2915](https://github.com/PostHog/posthog-js/pull/2915) [`e105fd0`](https://github.com/PostHog/posthog-js/commit/e105fd06334e6953ed923c15f6b1392cafce0322) Thanks [@richardsolomou](https://github.com/richardsolomou)! - feat(llma): add time to first token reporting
  (2026-01-29)

## 7.7.0

### Minor Changes

- [#2982](https://github.com/PostHog/posthog-js/pull/2982) [`ce9b4db`](https://github.com/PostHog/posthog-js/commit/ce9b4dbbecfd831f76d974ae74a0b84952c3996f) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Add prompt management functions.
  (2026-01-28)

## 7.6.1

### Patch Changes

- Updated dependencies [[`8c0c495`](https://github.com/PostHog/posthog-js/commit/8c0c495caaf4cd7f950cbc77fdfc1df499772008)]:
  - @posthog/core@1.15.0
  - posthog-node@5.24.4

## 7.6.0

### Minor Changes

- [#2955](https://github.com/PostHog/posthog-js/pull/2955) [`6db4b48`](https://github.com/PostHog/posthog-js/commit/6db4b487c0e14707c14e248c620eced5ef4166e0) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Add `rawUsage` field to capture raw provider usage metadata for backend cost calculations
  (2026-01-27)

### Patch Changes

- [#2974](https://github.com/PostHog/posthog-js/pull/2974) [`93da719`](https://github.com/PostHog/posthog-js/commit/93da719335372135a5ebefddeb9f6ed571d4ef5d) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@google/genai@^1.38.0` ↗︎](https://www.npmjs.com/package/@google/genai/v/1.38.0) (from `^1.34.0`, in `dependencies`) - Updated dependency [`@langchain/core@^1.1.17` ↗︎](https://www.npmjs.com/package/@langchain/core/v/1.1.17) (from `^1.1.8`, in `dependencies`) (2026-01-27)

- [#2977](https://github.com/PostHog/posthog-js/pull/2977) [`5544606`](https://github.com/PostHog/posthog-js/commit/5544606e159bd0589f04a9571b3ce99582b917bf) Thanks [@andrewm4894](https://github.com/andrewm4894)! - fix: sanitize base64 images before formatting in Responses API to prevent 413 payload-too-large errors
  (2026-01-27)
- Updated dependencies [[`f51560c`](https://github.com/PostHog/posthog-js/commit/f51560caf78386cef5278f7cf0e9f253b2ec0e50)]:
  - @posthog/core@1.14.1
  - posthog-node@5.24.3

## 7.5.4

### Patch Changes

- Updated dependencies [[`933c763`](https://github.com/PostHog/posthog-js/commit/933c7639ae30390ca562a0891d59649711b53522)]:
  - @posthog/core@1.14.0
  - posthog-node@5.24.2

## 7.5.3

### Patch Changes

- Updated dependencies [[`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705)]:
  - @posthog/core@1.13.0
  - posthog-node@5.24.1

## 7.5.2

### Patch Changes

- Updated dependencies [[`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054), [`f0cbc0d`](https://github.com/PostHog/posthog-js/commit/f0cbc0d8e4e5efc27d9595676e886d6d3d3892f4)]:
  - @posthog/core@1.12.0
  - posthog-node@5.24.0

## 7.5.1

### Patch Changes

- Updated dependencies [[`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11)]:
  - @posthog/core@1.11.0
  - posthog-node@5.23.0

## 7.5.0

### Minor Changes

- [#2930](https://github.com/PostHog/posthog-js/pull/2930) [`c9b773a`](https://github.com/PostHog/posthog-js/commit/c9b773aefd25fcc81a60dff02348e8e724b87565) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: Bump node min. ^20.20.0 || >=22.22.0 due to https://nodejs.org/en/blog/vulnerability/january-2026-dos-mitigation-async-hooks
  (2026-01-19)

### Patch Changes

- Updated dependencies [[`c9b773a`](https://github.com/PostHog/posthog-js/commit/c9b773aefd25fcc81a60dff02348e8e724b87565)]:
  - posthog-node@5.22.0

## 7.4.3

### Patch Changes

- Updated dependencies [[`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2)]:
  - @posthog/core@1.10.0
  - posthog-node@5.21.1

## 7.4.2

### Patch Changes

- [#2852](https://github.com/PostHog/posthog-js/pull/2852) [`308daf0`](https://github.com/PostHog/posthog-js/commit/308daf00035a7e38b2bc5969bf0cbe3ccacae5f6) Thanks [@andrewm4894](https://github.com/andrewm4894)! - fix(vercel): preserve prototype getter properties when wrapping models
  (2026-01-12)

## 7.4.1

### Patch Changes

- [#2859](https://github.com/PostHog/posthog-js/pull/2859) [`636e25f`](https://github.com/PostHog/posthog-js/commit/636e25f8a54c44094dfb7f771fa0573fb3c531c1) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Fixes cache creation cost for Vercel V3 with Anthropic
  (2026-01-08)

## 7.4.0

### Minor Changes

- [#2593](https://github.com/PostHog/posthog-js/pull/2593) [`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026) Thanks [@daibhin](https://github.com/daibhin)! - track LLMA trace_id on exceptions and exception_id on traces
  (2026-01-08)

### Patch Changes

- Updated dependencies [[`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026), [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514)]:
  - posthog-node@5.20.0
  - @posthog/core@1.9.1

## 7.3.2

### Patch Changes

- [#2838](https://github.com/PostHog/posthog-js/pull/2838) [`c64a15d`](https://github.com/PostHog/posthog-js/commit/c64a15da69a059a539acf8b75c3be47200028e0b) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Fixes cache creation cost for Langchain with Anthropic
  (2026-01-07)

- [#2842](https://github.com/PostHog/posthog-js/pull/2842) [`0f508e9`](https://github.com/PostHog/posthog-js/commit/0f508e91ca8a8622e69728a0c00a79aaaa387e9a) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Fixes an error with certain AI imports when using CJS (`TypeError: Class extends value undefined is not a constructor or null`)
  (2026-01-07)

## 7.3.1

### Patch Changes

- [#2850](https://github.com/PostHog/posthog-js/pull/2850) [`b5dbf56`](https://github.com/PostHog/posthog-js/commit/b5dbf56a6482025629a573c44cc8518cfde798c7) Thanks [@andrewm4894](https://github.com/andrewm4894)! - fix(gemini): expose all GoogleGenAI constructor parameters in wrapper

  The `MonitoringGeminiConfig` interface now extends `GoogleGenAIOptions` from `@google/genai`, allowing users to pass all available constructor parameters like `googleAuthOptions` and `httpOptions` without TypeScript errors. (2026-01-06)

## 7.3.0

### Minor Changes

- [#2711](https://github.com/PostHog/posthog-js/pull/2711) [`8c3a21e`](https://github.com/PostHog/posthog-js/commit/8c3a21e6b857752677af50ccc7b0c7b5821e1a6d) Thanks [@andrewm4894](https://github.com/andrewm4894)! - Add support for both Vercel AI SDK 5 and 6

  Changes:
  - Runtime version detection via `model.specificationVersion`
  - Support both `LanguageModelV2` (SDK 5) and `LanguageModelV3` (SDK 6)
  - `@ai-sdk/provider` is now an optional peer dependency (supports both v2 and v3)
  - Removed unused `ai` peer dependency (only type imports from `@ai-sdk/provider` are used)
  - No breaking changes - existing SDK 5 users can continue without modification (2025-12-22)

### Patch Changes

- [#2789](https://github.com/PostHog/posthog-js/pull/2789) [`6b415a0`](https://github.com/PostHog/posthog-js/commit/6b415a07c69f36cbfadb181ba7e8606e9a4e92f0) Thanks [@andrewm4894](https://github.com/andrewm4894)! - fix: extract model from response for OpenAI stored prompts

  When using OpenAI stored prompts, the model is defined in the OpenAI dashboard rather than passed in the API request. This change adds a fallback to extract the model from the response object when not provided in kwargs. (2025-12-22)

- Updated dependencies [[`04065b9`](https://github.com/PostHog/posthog-js/commit/04065b9942da4545553859af5195587e5348bceb)]:
  - posthog-node@5.18.0

## 7.2.2

### Patch Changes

- [#2761](https://github.com/PostHog/posthog-js/pull/2761) [`6f5db7c`](https://github.com/PostHog/posthog-js/commit/6f5db7cb6d96bcd67193f0ad0e08ec7756be8c67) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`@anthropic-ai/sdk@^0.71.2` ↗︎](https://www.npmjs.com/package/@anthropic-ai/sdk/v/0.71.2) (from `^0.67.1`, in `dependencies`) - Updated dependency [`@google/genai@^1.33.0` ↗︎](https://www.npmjs.com/package/@google/genai/v/1.33.0) (from `^1.31.0`, in `dependencies`) - Updated dependency [`@langchain/core@^1.1.5` ↗︎](https://www.npmjs.com/package/@langchain/core/v/1.1.5) (from `^1.1.4`, in `dependencies`) - Updated dependency [`ai@^5.0.113` ↗︎](https://www.npmjs.com/package/ai/v/5.0.113) (from `^5.0.107`, in `dependencies`) - Updated dependency [`langchain@^1.2.0` ↗︎](https://www.npmjs.com/package/langchain/v/1.2.0) (from `^1.1.5`, in `dependencies`) (2025-12-16)

## 7.2.1

### Patch Changes

- [#2690](https://github.com/PostHog/posthog-js/pull/2690) [`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4) Thanks [@robbie-c](https://github.com/robbie-c)! - Related to https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182

  We didn't include any of the vulnerable deps in any of our packages, however we did have them as dev / test / example project dependencies.

  There was no way that any of these vulnerable packages were included in any of our published packages.

  We've now patched out those dependencies.

  Out of an abundance of caution, let's create a new release of all of our packages. (2025-12-04)

- Updated dependencies [[`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4)]:
  - posthog-node@5.17.1

## 7.2.0

### Minor Changes

- [#2619](https://github.com/PostHog/posthog-js/pull/2619) [`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86) Thanks [@hpouillot](https://github.com/hpouillot)! - package deprecation
  (2025-11-24)

### Patch Changes

- Updated dependencies [[`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86)]:
  - posthog-node@5.14.0

## 7.1.2

### Patch Changes

- [#2618](https://github.com/PostHog/posthog-js/pull/2618) [`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe) Thanks [@marandaneto](https://github.com/marandaneto)! - last version was compromised
  (2025-11-24)
- Updated dependencies [[`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe)]:
  - posthog-node@5.13.3

## 7.1.1

### Patch Changes

- [#2591](https://github.com/PostHog/posthog-js/pull/2591) [`3dbf325`](https://github.com/PostHog/posthog-js/commit/3dbf325e21387cb704142c0f0592ad4616e49f8b) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Fixes a bug that incorrectly calculated cache costs for non-Anthropic Langchain providers
  (2025-11-21)

## 7.1.0

### Minor Changes

- [#2498](https://github.com/PostHog/posthog-js/pull/2498) [`aa9f637`](https://github.com/PostHog/posthog-js/commit/aa9f63715d70428c8773c0c6e3d334497ffd3ad4) Thanks [@Tehnix](https://github.com/Tehnix)! - Added support for OpenAI audio transcriptions API. You can now track and monitor OpenAI Whisper transcription requests through the @posthog/ai SDK, with support for both streaming and non-streaming transcriptions, verbose JSON responses, and all standard transcription parameters (language, response_format, timestamp_granularities).

## 7.0.0

### Major Changes

- [#2554](https://github.com/PostHog/posthog-js/pull/2554) [`8e8d2f5`](https://github.com/PostHog/posthog-js/commit/8e8d2f530f0676463b6e36a710f4301119960e2e) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Update LLM provider SDKs to latest versions
  - `openai`: **5.20.1 → 6.8.1**
  - `@anthropic-ai/sdk`: 0.63.1 → 0.67.0
  - `@google/genai`: 1.19.0 → 1.29.0
  - `langchain`: **0.3.33 → 1.0.0**
  - `@langchain/core`: **0.3.75 → 1.0.0**
  - `ai`: 5.0.42 → 5.0.87
  - `zod`: 4.1.5 → 4.1.8

## 6.6.0

### Minor Changes

- [#2518](https://github.com/PostHog/posthog-js/pull/2518) [`aca2775`](https://github.com/PostHog/posthog-js/commit/aca27758b350966ace7b7f051148b47d345a9f9c) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - feat(llma): send number of web searches calls

## 6.5.1

### Patch Changes

- [#2537](https://github.com/PostHog/posthog-js/pull/2537) [`fb2fa06`](https://github.com/PostHog/posthog-js/commit/fb2fa06d50fe6527c77d84305dc9ddeb69a30438) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - fix(llma): cache cost calculation in the LangChain callback

## 6.5.0

### Minor Changes

- [#2496](https://github.com/PostHog/posthog-js/pull/2496) [`7253bb3`](https://github.com/PostHog/posthog-js/commit/7253bb30b6305b29f885eed2c542f2f6686efb0f) Thanks [@andrewm4894](https://github.com/andrewm4894)! - feat: add $ai_framework property for framework integrations

  Adds a simple `$ai_framework` property to AI events when using framework layers (LangChain, Vercel AI SDK). Direct provider calls (OpenAI, Anthropic, Gemini) do not include this property, eliminating redundant data where framework would duplicate the provider name.

  **Example with framework:**

  ```json
  {
    "$ai_framework": "langchain",
    "$ai_provider": "openai",
    "$ai_model": "gpt-4"
  }
  ```

  **Example without framework:**

  ```json
  {
    "$ai_provider": "openai",
    "$ai_model": "gpt-4"
  }
  ```

## 6.4.4

### Patch Changes

- [#2468](https://github.com/PostHog/posthog-js/pull/2468) [`873538b`](https://github.com/PostHog/posthog-js/commit/873538b9615626ad274be559f93a5fbaaa8ba8b9) Thanks [@andrewm4894](https://github.com/andrewm4894)! - fix: prevent [object Object] in content serialization - structured content is now properly JSON-stringified instead of being converted to "[object Object]"

## 6.4.3

### Patch Changes

- [#2364](https://github.com/PostHog/posthog-js/pull/2364) [`d91fef6`](https://github.com/PostHog/posthog-js/commit/d91fef61a4e866a02b9543234501487803fe4a5f) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update Anthropic SDK

## 6.4.2

### Patch Changes

- [#2354](https://github.com/PostHog/posthog-js/pull/2354) [`1118d4d`](https://github.com/PostHog/posthog-js/commit/1118d4d0e9dad1bb0471fab0036695722c52ad85) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Ensure consistent hadling of system prompts

## 6.4.1

### Patch Changes

- [#2299](https://github.com/PostHog/posthog-js/pull/2299) [`80a262c`](https://github.com/PostHog/posthog-js/commit/80a262c728cd893a79090e9019c08640961dada1) Thanks [@k11kirky](https://github.com/k11kirky)! - Fix for zod schema

## 6.4.0

### Minor Changes

- [#2317](https://github.com/PostHog/posthog-js/pull/2317) [`14bb69e`](https://github.com/PostHog/posthog-js/commit/14bb69ef36d13e08a4af2aa506e5caaa19d1684a) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Dependencies updated to support latest APIs from provider SDKs

## 6.3.3

### Patch Changes

- [#2324](https://github.com/PostHog/posthog-js/pull/2324) [`0b7ec25`](https://github.com/PostHog/posthog-js/commit/0b7ec2513da8c57df33fe578c2f9cbca33a29829) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Ensure Posthog parameters are not passed to any provider

## 6.3.2

### Patch Changes

- [#2272](https://github.com/PostHog/posthog-js/pull/2272) [`9eccea4`](https://github.com/PostHog/posthog-js/commit/9eccea4b7d6a11468d9c890eae4b51be8710c9cf) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Don't send Posthog specific params to OpenAI

## 6.3.1

### Patch Changes

- [#2264](https://github.com/PostHog/posthog-js/pull/2264) [`cb5dd15`](https://github.com/PostHog/posthog-js/commit/cb5dd15632b3436db21b320a84d76fe739851a2f) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Fixes noisy truncation function

## 6.3.0

### Minor Changes

- [#2253](https://github.com/PostHog/posthog-js/pull/2253) [`6461420`](https://github.com/PostHog/posthog-js/commit/6461420953d741dccae434d55637665c4c9f98dc) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Adds support for embeddings for OpenAI and Azure OpenAI

## 6.2.0

### Minor Changes

- [#2252](https://github.com/PostHog/posthog-js/pull/2252) [`a806e49`](https://github.com/PostHog/posthog-js/commit/a806e494bc995cad4526fbac29a150e3942cae37) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - send ai library version in events

## 6.1.2

### Patch Changes

- [#2230](https://github.com/PostHog/posthog-js/pull/2230) [`8ed50be`](https://github.com/PostHog/posthog-js/commit/8ed50be767028eaaa8b3ce4f299d6878c35c4ced) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Fixes tool calls for streaming providers

## 6.1.1

### Patch Changes

- [#2217](https://github.com/PostHog/posthog-js/pull/2217) [`fdfceeb`](https://github.com/PostHog/posthog-js/commit/fdfceebf349242e47bb4e444d60f8fc546663581) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - add base64 inline image sanitization

## 6.1.0

### Minor Changes

- [#2216](https://github.com/PostHog/posthog-js/pull/2216) [`57752f4`](https://github.com/PostHog/posthog-js/commit/57752f4163ec3a52fd378a6e6a4473d26e7f3c2c) Thanks [@k11kirky](https://github.com/k11kirky)! - Add support for reasoning and cache tokens in gemini + fix token calc in vercel

## 6.0.1

### Patch Changes

- [#2199](https://github.com/PostHog/posthog-js/pull/2199) [`d887947`](https://github.com/PostHog/posthog-js/commit/d887947317fed0da3737b752c1f5e680fddd44eb) Thanks [@k11kirky](https://github.com/k11kirky)! - Fix bug with vercel output mapping

## 6.0.0

### Major Changes

- [#2191](https://github.com/PostHog/posthog-js/pull/2191) [`65d72b4`](https://github.com/PostHog/posthog-js/commit/65d72b4f1495b3a932936d87ca53b518f0a7b9da) Thanks [@k11kirky](https://github.com/k11kirky)! - Updated Vercel AI SDK to v5

### Patch Changes

- [#2195](https://github.com/PostHog/posthog-js/pull/2195) [`f6fdd8e`](https://github.com/PostHog/posthog-js/commit/f6fdd8ecd8b011162e34263f7096e190b4b9c453) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Fix tool calls for all non-streaming providers

## 5.2.3

### Patch Changes

- [#2173](https://github.com/PostHog/posthog-js/pull/2173) [`d4204f4`](https://github.com/PostHog/posthog-js/commit/d4204f473ebaee42c696523306ea8e6fe97f0dfd) Thanks [@Radu-Raicea](https://github.com/Radu-Raicea)! - Fix bug where tool calls were not sent in LangChain

## 5.2.2

- Add support for parsing tool calls from reasoning models in LangChain by converting the tool call format to the expected shape

## 5.2.1

- Fix crash when importing @posthog/ai with OpenAI SDK v5.x by deferring access to Chat, Completions, and Responses classes until runtime

## 5.2.0

- Fix anonymous events

## 5.1.0

- Add responses + parse

## 5.0.1

- Bump posthog-node to v5.0.0

## 5.0.0

- Major bump for breaking change:
- Require node engine >20
- support for @google/genai

## 4.4.0

- Make `posthog-node` a peer dependency to avoid bundling implementation code

## 4.3.2

- Fix exported file extensions to work with older Node versions

## 4.3.1

- Remove fullDebug mode
- Add posthogCaptureImmediate to await a promise for each capture (for serverless environments)
- Fix openai test

## 4.2.1

- Add fullDebug mode and limit full size of event input

## 4.1.0

- add truncation to vercel ai sdk inputs and outputs

## 4.0.1

- add new util to sanitize inputs, outputs and errors

## 4.0.0

- feat: separate out packages as separate exports so you can import { OpenAI } from @posthog/ai/openai and reduce import size

## 3.3.2 - 2025-03-25

- fix: langchain name mapping

## 3.3.1 - 2025-03-13

- fix: fix vercel output mapping and token caching

## 3.3.0 - 2025-03-08

- feat: add reasoning and cache tokens to openai and anthropic
- feat: add tool support for vercel
- feat: add support for other media types vercel

## 3.2.1 - 2025-02-11

- fix: add experimental_wrapLanguageModel to vercel middleware supporting older versions of ai

## 3.2.0 - 2025-02-11

- feat: change how we handle streaming support for openai and anthropic

## 3.1.1 - 2025-02-07

- fix: bump ai to 4.1.0

## 3.1.0 - 2025-02-07

- feat: add posthogCostOverride, posthogModelOverride, and posthogProviderOverride to sendEventToPosthog for vercel

## 2.4.0 - 2025-02-03

- feat: add anthropic support for sdk
