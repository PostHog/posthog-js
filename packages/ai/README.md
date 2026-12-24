# PostHog AI package

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Documentation

- [AI observability installation docs](https://posthog.com/docs/ai-observability/installation)
- [AI observability docs](https://posthog.com/docs/ai-observability)

## Wrap your own client

Pass a client you already created to a wrapper function with your PostHog client. It returns your own client, instrumented, and the covered methods accept `posthog*` fields on each request.

```ts
import OpenAI from 'openai'
import { wrapOpenAI } from '@posthog/ai/openai'

const openai = wrapOpenAI(new OpenAI({ apiKey }), { posthog })
await openai.responses.create({ model: 'gpt-5-mini', input: 'Hello', posthogDistinctId: 'user_123' })
```

`wrapOpenAI` also accepts an `AzureOpenAI` client.

`withOptions()` on a wrapped client, or on the deprecated `PostHogOpenAI`, `PostHogAzureOpenAI` and `PostHogAnthropic` classes below, returns a client that is also instrumented.

```ts
import Anthropic from '@anthropic-ai/sdk'
import { wrapAnthropic } from '@posthog/ai/anthropic'

const anthropic = wrapAnthropic(new Anthropic({ apiKey }), { posthog })
await anthropic.messages.create({ model, max_tokens: 1024, messages, posthogDistinctId: 'user_123' })
```

```ts
import { GoogleGenAI } from '@google/genai'
import { wrapGoogleGenAI } from '@posthog/ai/gemini'

const genai = wrapGoogleGenAI(new GoogleGenAI({ apiKey }), { posthog })
await genai.models.generateContent({ model, contents, posthogDistinctId: 'user_123' })
```

Each wrapper captures these methods:

- `wrapOpenAI` with an `OpenAI` client: `chat.completions.create` and the helpers that call it, such as `parse`, `stream` and `runTools`; `responses.create`, `parse` and `stream`; `embeddings.create`; `audio.transcriptions.create`. `responses.retrieve` and `responses.cancel` complete the event for a background response started with `responses.create`, using the `posthog*` fields of that call, and take none of their own.
- `wrapOpenAI` with an `AzureOpenAI` client: the same methods, except `audio.transcriptions.create`.
- `wrapAnthropic`: `messages.create`, and `messages.stream` and `messages.parse`, which call it.
- `wrapGoogleGenAI`: `models.generateContent`, `models.generateContentStream`, `models.embedContent` and `interactions.create`.

Every other method, including Gemini `chats`, goes straight to the SDK and is not captured.

The fields are `posthogDistinctId`, `posthogTraceId`, `posthogProperties`, `posthogPrivacyMode`, `posthogGroups`, `posthogModelOverride`, `posthogProviderOverride`, `posthogCostOverride`, `posthogCaptureImmediate` and `posthogOptions`.

The SDK helpers `chat.completions.parse`, `chat.completions.stream`, `responses.stream` and `messages.stream` accept `posthog*` fields, but their types do not list them, so they are not type-checked or autocompleted.

### Deprecated client classes

These exports are deprecated and are removed in the next major version. They now call the wrappers above, and the client classes log a warning once per process.

| Entry point             | Deprecated export                                                                                                     | Replacement                                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `@posthog/ai/openai`    | `PostHogOpenAI`, its `OpenAI` alias and the default export                                                            | `wrapOpenAI(new OpenAI(options), { posthog })`                                                                                              |
| `@posthog/ai/openai`    | `AzureOpenAI`                                                                                                         | `wrapOpenAI(new AzureOpenAI(options), { posthog })`                                                                                         |
| `@posthog/ai/openai`    | `WrappedChat`, `WrappedCompletions`, `WrappedResponses`, `WrappedEmbeddings`, `WrappedAudio`, `WrappedTranscriptions` | `chat`, `chat.completions`, `responses`, `embeddings`, `audio` and `audio.transcriptions` of `wrapOpenAI(new OpenAI(options), { posthog })` |
| `@posthog/ai/anthropic` | `PostHogAnthropic`, its `Anthropic` alias and the default export                                                      | `wrapAnthropic(new Anthropic(options), { posthog })`                                                                                        |
| `@posthog/ai/anthropic` | `WrappedMessages`                                                                                                     | `messages` of `wrapAnthropic(new Anthropic(options), { posthog })`                                                                          |
| `@posthog/ai/gemini`    | `PostHogGoogleGenAI`, its `Gemini` and `GoogleGenAI` aliases and the default export                                   | `wrapGoogleGenAI(new GoogleGenAI(options), { posthog })`                                                                                    |
| `@posthog/ai/gemini`    | `WrappedModels`                                                                                                       | `models` of `wrapGoogleGenAI(new GoogleGenAI(options), { posthog })`                                                                        |

- The `Wrapped*` classes still extend the same SDK classes as before, where they did. Built by hand over any client, including an `AzureOpenAI` one, the OpenAI ones report the `openai` provider and capture transcriptions, as before.
- The deprecated Gemini class still returns the stream generator directly from `models.generateContentStream`. `wrapGoogleGenAI` returns the SDK's `Promise` of it, so `await` the call.
- Non-streaming Anthropic `messages.create` with `posthog*` fields is now typed as `APIPromise<Message>`, not a union.

## Privacy mode

Create the client with `new PostHog(key, { privacyMode: true })` to turn on privacy mode for every integration.
Per-call `privacyMode` settings can turn it on for one call, but cannot turn it off.

In privacy mode, events carry no prompts, outputs, or tool inputs and results.
`$ai_error` holds only the error class, HTTP status, provider error code, parameter name, request ID, and cause classes.
Exception autocapture skips these errors, and Vercel AI SDK events omit provider metadata.
For OpenTelemetry, pass `privacyMode: true` to `PostHogTraceExporter`, or to `PostHogSpanProcessor` when its `client` is not in privacy mode.

Remote MCP tool `headers` and `authorization` values are always replaced with `[REDACTED]`.

## Event options

Pass posthog-node per-event options with `posthogOptions` on a wrapped provider call or on `withTracing()`, or with `options` on the LangChain callback handler and the OpenAI Agents, Claude Agent SDK, Google ADK and Genkit integrations.

```ts
await openai.responses.create({
  model: 'gpt-5-mini',
  input: 'Hello',
  posthogDistinctId: 'user_123',
  posthogOptions: { process_person_profile: false },
})

const handler = new LangChainCallbackHandler({ client: posthog, options: { process_person_profile: false } })
```

- Per-call options beat options from `registerOptions()` and `withContext()`.
- An event with no distinct id always has person processing turned off, whatever its options say.
- posthog-node 5.x.x has no per-event options. `@posthog/ai` sends each option posthog-node 5.x.x knows in the form it reads, and drops other keys.
- An `options` value that is not an object is logged and ignored. The event is still sent.

## Gemini Interactions

`wrapGoogleGenAI(...).interactions.create` traces foreground model calls with `@google/genai` 2.18 or later in the 2.x series. The deprecated `PostHogGoogleGenAI` class traces them the same way.
Existing `models` calls remain compatible with the supported 1.x SDK range.
Agent and background interactions go to the SDK unchanged and are not captured, because their completion needs separate lifecycle tracking.
Responses in the format of SDKs older than 2.18 are returned unchanged, without an event.

Regular and streamed calls capture text, tool-call IDs, media metadata, and reported token usage.
Interrupted streams retain the usage observed before cancellation or failure; these counts may be incomplete.
Provider requests, responses, and stream events are preserved.
Privacy mode suppresses input/output even when full AI capture is enabled.

Modality pricing and image previews depend on corresponding PostHog ingestion and viewer support.
Recognizing an audio or image token count does not establish that the selected model has a dedicated catalog rate.

## Tool-result capture

Tool results share JSON-safe normalization and binary redaction while retaining
provider-specific size limits pending agreement on a shared capture policy:

- Gemini retains its 5,000 UTF-8-byte whole-result ceiling. Small results preserve
  their structure; oversized serialized results become a marked text preview
  (up to 5,015 bytes before the event is JSON encoded). This also bounds combined
  `response` and `parts` payloads, so later fields can be omitted.
- Claude Agent SDK retains up to 5,000 UTF-8 bytes per string value, followed by
  the existing truncation marker (up to 5,015 bytes before JSON encoding). Objects
  and arrays preserve their structure and later fields.
- OpenAI Chat Completions and Responses, including Azure's shared capture paths,
  and direct Anthropic retain their existing string capture behavior. This change
  does not introduce a new 5 KB cap on opaque tool-output strings or text blocks.
  Responses keeps its existing serialized analytics input representation.
- Vercel AI SDK provider-executed tool results in the output keep their structure up
  to 200,000 UTF-8 bytes per result; a larger result becomes a marked text preview.
  Tool results and files in one event also share a 7.5 MiB budget, and a result that
  no longer fits is recorded as `[Truncated]`. Full AI capture lifts both limits for
  tool results on `posthog-node` 6. On `posthog-node` 5 the 7.5 MiB budget still applies,
  because that version drops an AI event over 8 MiB whole.

Only provider-recognized result payloads are normalized, including Anthropic MCP
and server-tool results and Responses code-interpreter outputs and file-search
results. Arbitrary text is not parsed into JSON. Roles, linking IDs, error flags,
and media metadata are preserved. Analytics preparation does not change provider
requests or application results.

Traversal safeguards still apply. Full AI capture bypasses binary redaction and
size caps, while privacy mode takes precedence and omits input and output content.
Full capture does not disable traversal safeguards.

These limits are not a whole-event size guarantee. Many small fields, long opaque
strings, or repeated results can still produce large events, and events that
exceed transport limits may be dropped. A uniform history or event budget needs
an agreed retention policy before changing these existing limits.

## Claude Agent SDK

The `@posthog/ai/claude-agent-sdk` integration accepts string and streamed prompts.
Each turn has its own captured input, output, and cost, calculated from the SDK's cumulative cost total.
Generation latency includes the SDK's reported time to first token.

Give queued prompts a `uuid` so the SDK can match replies to their input, including reordered prompts.
When a reply cannot be matched and several prompts are pending, ambiguous prompt content is omitted.
With a function-based `distinctId`, events wait for the turn's result and share its resolved identity.
If the query stops without a result or the resolver throws, those events are captured anonymously.

Tool spans include elapsed time and the returned output when available.
Tools without a result are finalized with their observed elapsed time when the turn or iteration ends.
Strings in assistant output and original tool-span inputs/outputs retain their
separate 200,000 UTF-8-byte limit. Tool results repeated in generation input use
its existing 5,000-byte per-string history limit described above.
Full AI capture removes these string limits.

Generation metrics cover the main agent.
The SDK does not forward subagent token streams, and its reported trace cost also includes subagent and internal calls, so it can exceed the sum of captured generation costs.
See the SDK's [streaming limits](https://code.claude.com/docs/en/agent-sdk/streaming-output) and [cost accounting](https://code.claude.com/docs/en/agent-sdk/cost-tracking).

Stopping iteration finalizes the generation data received so far.
When iterating manually, await the query's `return()` or `Symbol.asyncDispose` method before shutting down PostHog.
The SDK's synchronous `close()` method also starts finalization; await `return()` afterward to wait for it.

## Genkit

`PostHogGenkitSpanProcessor` from `@posthog/ai/genkit` reads the OpenTelemetry spans that Genkit already creates.
Pass it to Genkit's `enableTelemetry({ spanProcessors: [...] })` from `genkit/tracing`, or to your own OpenTelemetry SDK.

With npm, install with `npm install --legacy-peer-deps`, or add `legacy-peer-deps=true` to `.npmrc`.
Without it, npm stops with `ERESOLVE`: Genkit 1.x installs `@opentelemetry/exporter-trace-otlp-http` 0.52, and `@posthog/ai/otel` declares it as an optional peer `>=0.200.0`.
The Genkit processor does not import OpenTelemetry, so the older version is safe. pnpm only warns.

- The root span of a trace, usually a flow, becomes an `$ai_trace`.
- Each model call becomes an `$ai_generation`. The provider and model come from the Genkit model name, for example `vertexai/gemini-2.5-flash`.
- Each embedder call becomes an `$ai_embedding`, without the vectors. Genkit does not report embedding token counts, so these events have no cost.
- Tool calls, `generate` steps and other Genkit actions become `$ai_span` events.

The `googleai` and `vertexai` plugin names are sent as the `gemini` and `vertex` providers, the same names the other integrations use.
A streamed model call gives one `$ai_generation` with the complete response.
Model parameters include only the common sampling settings.
In span input and output, credential fields such as `apiKey`, `authorization` and `headers` are replaced with `[REDACTED]`.
When `distinctId` is not set, events use the distinct ID from `client.withContext()` when each span starts, even if it ends outside that context.
In serverless functions, `await flushTracing()` from `genkit/tracing` before the function returns, so the PostHog client sends its queued events.
Capture and flush failures never reach the Genkit flow. Pass `onError` to see them.

## Questions?

### [Check out our community page.](https://posthog.com/posts)

## Datasets, scorers, and offline evaluations

Import the server-only API from `@posthog/ai/evaluations`. It has no model-provider runtime
requirements and does not require a `posthog-node` analytics client. Every network method
returns a Promise that resolves only after a validated server acknowledgment; there is no
capture queue or flush step. Your application executes models and evaluators.

For this example, give the project's secret API key `dataset:read`, `llm_analytics:read`, and
`offline_evaluation_ingestion:write`. You can also pass a personal API key to `secretKey`.

```ts
import { OfflineEvaluations, EvaluationItem } from '@posthog/ai/evaluations'

const evaluations = new OfflineEvaluations({
  projectId: 123,
  secretKey: process.env.POSTHOG_PROJECT_SECRET_API_KEY!,
  // host: 'https://eu.posthog.com',
  // timeoutMs: 15_000,
  // maxRetries: 3, // additional attempts, only for operations safe to replay
})

try {
  const snapshot = await evaluations.datasets.snapshot(datasetId)
  const scorer = await evaluations.scorers.get(scorerId)
  const experiment = await evaluations.createExperiment({
    name: 'Answer quality',
    datasetRevisionId: snapshot.revisionId,
    runSource: 'ci',
  })

  for await (const row of snapshot) {
    // Implement these functions in your application.
    const output = await runApplication(row.input)
    const value = await scoreOutput(output, row.expectedOutput)
    await experiment.uploadResult({
      item: EvaluationItem.fromDatasetItem(row, { output }),
      scorerVersionId: scorer.currentVersionId,
      value,
    })
  }
  await experiment.complete()
} finally {
  evaluations.close()
}
```

`datasets` provides create/get/list/update/archive/restore, item management, revision/version
history, and `snapshot`. Item mutations require the current `baseVersion`. Supply a stable
`clientItemId` to make item creation retryable. Snapshots pin both the numeric revision and its
UUID before iteration. `snapshot.iterItems({ pageSize, signal })` fetches one page at a time;
repeated iteration starts again at the same revision. Keep the client open until reads finish.
Use the snapshot's `revisionId` for the experiment, even when individual items were introduced
in earlier revisions. Source output and trace provenance never become a new execution's output.

Set `modelVersion` on `new EvaluationItem({ modelVersion, output })` or
`EvaluationItem.fromDatasetItem(row, { modelVersion, output })` to identify the model used for
that execution. Each item can override the experiment's `modelVersion`; omitted or null values
inherit the experiment default on the server. Dataset metadata never supplies this model.
Model identifiers must be nonempty strings of at most 255 characters and are preserved without
trimming. For a new model execution, declare a new item UUID. To correct the attribution of an
accepted item, use `updateItem` with `modelVersion`. Keep the original declaration for upload retries.

`scorers` provides create/get/list/update/createVersion/getVersion/listVersions/validateComposition. Configurations
are typed by `kind`: `boolean`, `numeric`, or `categorical`. Store `currentVersionId` to pin a
configuration. Metadata updates do not create versions; explicit `createVersion` does, including
when the configuration is unchanged. Optional `baseVersion` detects conflicting version writes.
Scorer names are not unique. A result with `status: 'ok'` means the evaluator succeeded; its score
may still fail the pinned scorer's passing rule. Other statuses are `error`, `skipped`, and
`not_applicable`, and carry no score.

### Composite scorers

Composite scorers calculate an item score on the server from exact, pinned versions of reported
scorers. This requires the composite scorer backend rollout. Ordinary scorer requests and uploads
remain compatible with older backends.

```ts
import { EvaluationItem, EvaluationResult } from '@posthog/ai/evaluations'

const quality = await evaluations.scorers.get(qualityScorerId)
const safety = await evaluations.scorers.get(safetyScorerId)
const composition = {
  expression: 'quality * number(safe)',
  inputs: [
    { alias: 'quality', scorerVersionId: quality.currentVersionId },
    { alias: 'safe', scorerVersionId: safety.currentVersionId },
  ],
}
// Validation checks syntax, input access, and types without saving a scorer.
await evaluations.scorers.validateComposition({ kind: 'numeric', composition, config: { min: 0, max: 1 } })
const combined = await evaluations.scorers.create({
  name: 'Safe answer quality',
  kind: 'numeric',
  config: { min: 0, max: 1 },
  calculation: 'composite',
  composition,
})
const experiment = await evaluations.createExperiment({
  name: 'Combined quality',
  expectedItemCount: 1,
  expectedResultCount: 3,
})
const item = new EvaluationItem({ input: 'Question', output: 'Answer' })
const receipt = await experiment.uploadResults([
  new EvaluationResult({ item, scorerVersionId: quality.currentVersionId, value: 0.8 }),
  new EvaluationResult({ item, scorerVersionId: safety.currentVersionId, value: true }),
  new EvaluationResult({ item, scorerVersionId: combined.currentVersionId, calculate: true }),
])
// An acknowledged calculation may have failed; inspect its stored outcome.
const outcome = receipt.chunks[0].results[2]
if (outcome.status === 'error') console.error(outcome.errorCode)
await experiment.complete()
```

The example uses numeric quality and Boolean safety scorers. Boolean inputs retain their raw
polarity; categorical inputs are lists of keys, usable as `"safe" in categories`. Formulas support
arithmetic, comparisons, membership, Boolean operators, conditionals, `number`, `min`, `max`, and
`abs`. They accept 1–16 inputs and up to 1,024 characters. Aliases must be unique lowercase
identifiers (`[a-z][a-z0-9_]{0,31}`), cannot be formula keywords/functions, and must occur in the
expression. Item formulas require reported item scorers. Numeric composite `step` values are unsupported.

Calculation mode and output kind are fixed after creation. Pass the complete `composition` to
`createVersion`, alongside `config` and optionally `baseVersion`. Source updates never change
existing pins: `inputScorers` exposes both pinned config and latest-version metadata.
`list({ calculation: 'composite', inputDefinitionId })` finds dependent composites.
Omitting `config` from `validateComposition` checks syntax and types only; runtime values and
output bounds are checked during ingestion. The SDK never evaluates formulas or discovers inputs.

Use `calculate: true` without a value, payload, error, evaluator trace, or evaluation time.
Ingestion-only keys must supply every pinned input in the same upload, including on exact retries.
Reusing stored inputs without resubmitting them requires both `evaluation:read` and
`llm_analytics:read` in addition to `offline_evaluation_ingestion:write`. Bulk uploads preserve caller order and keep all supplied results for a
composite-bearing item together, including intervening results. Group each item's results together
in large batches: an indivisible group exceeding 1,000 items/results or 5 MiB rejects the entire
bulk call before any request is sent.

Receipts expose stored `status` and `errorCode`. Input errors propagate as `composite_input_error`;
formula or output-rule failures use `composite_formula_error`. Accepted composite errors count
toward `expectedResultCount`, while derived results add no uploaded-result billing usage.
For retained results, exact upload retries acknowledge the original outcome and preserve later
corrections, subject to current access checks. Re-uploading a deleted result while the experiment
is open creates it again and counts as new usage for a reported result. Older reported receipts
without outcomes expose `status: null` and `errorCode: null`. Save and restore calculation
declarations with the same serialization and recovery methods as reported results.

### Experiment scores

Use a composite scorer with `scope: 'experiment'` to calculate one score for a completed
run. Each input references an item scorer version and specifies a statistic such as
`pass_rate` or `mean`. To set a default for future runs, create or publish the scorer
with `applyToSuiteKeys: ['agent-ci']` and create runs with `suiteKey: 'agent-ci'`.
Pass `experimentScorerVersionId` to select a specific version for a run. PostHog pins
the version on first creation and computes the score from accepted item results.

| Operation                              | Required scopes                              |
| -------------------------------------- | -------------------------------------------- |
| Dataset reads/writes                   | `dataset:read` / `dataset:write`             |
| Scorer reads/writes                    | `llm_analytics:read` / `llm_analytics:write` |
| Formula validation                     | `llm_analytics:read`                         |
| Experiment create/upload/complete/fail | `offline_evaluation_ingestion:write`         |
| Experiment tags                        | `evaluation:read` / `evaluation:write`       |
| Item and result revision reads         | `evaluation:read`                            |
| Item, result, and payload mutations    | `evaluation:write`                           |

These scopes apply to personal and project secret API keys. A project secret key belongs to one
project. Personal keys also need the user's resource permissions, including evaluation editor
access for corrections. Dataset exports require a personal API key with `dataset:read`.

Reading a result revision, editing or deleting a result or its payload, and deleting an item
also require `llm_analytics:read`. Personal keys need access to the affected scorers and composite inputs.

Feature availability and permissions are enforced by the service. Known ingestion hosts map to
the app API host; custom host path prefixes are preserved. Pagination exposes `nextOffset` or,
for scorer versions, `nextCursor`. Retain the original filters when requesting the next page.

### Correcting an accepted result

Use the stored IDs from the upload receipt. You can correct a score even after the experiment
closes. The service recomputes any dependent composite scores.

```ts
const experiment = evaluations.resumeExperiment(experimentId)
const resultId = uploadReceipt.results[0].id
const revision = await experiment.getResultRevision(resultId)
const corrected = await experiment.updateResult(resultId, { revision, status: 'ok', value: false })
await experiment.updateResultPayload(resultId, { revision: corrected, payload: { reasoning: 'Reviewed manually' } })
```

Use `getItemRevision`, `updateItem`, and `updateItemPayload` for item corrections.
Omitted fields keep their stored values. An explicit `null` clears a nullable field.
Each payload shares its owner's revision. A result change also advances the parent item's revision.
Updates return the current revision, including when an unchanged score keeps the same revision.
If an update acknowledgment returns a lower revision than you submitted, the promise rejects
with code `invalid_response` and persistence `unknown`.

Passing `payload: {}` stores an empty first payload or preserves the fields of an existing payload.
Either write advances the owner's revision. A deleted or expired payload rejects even `{}` with
HTTP 409 `payload_unavailable`. When you change a result's status from `error` to another status,
the server removes any stored `errorMessage` (wire field `error_message`) from its payload.

`deleteItemPayload` and `deleteResultPayload` remove only the stored payload. A deleted payload
cannot be restored on that record. `deleteItem` permanently removes the item and its results.
`deleteResult` removes the result and any dependent composites. Each delete takes the stored ID
and `{ revision }` and resolves to `undefined`.

The SDK sends each mutation once. If a write returns HTTP 409 `revision_conflict`, or the
response is lost, read the current state before deciding whether to submit another change.

### Recovery, cancellation, and payloads

`resumeExperiment(id)` is local and sends no request. Save creation `submission` and item/result
declarations before relying on process recovery. Use `EvaluationItem.toJSONString()` and
`EvaluationResult.toJSONString()` to save the exact **snake_case wire JSON** compatible with
Python, including large integers. Save attached items separately:

```ts
import { EvaluationItem, EvaluationResult } from '@posthog/ai/evaluations'

const savedItem = item.toJSONString()
const savedResult = result.toJSONString()
// Persist these strings directly; JSON.stringify would wrap them in another JSON string.
const restoredItem = EvaluationItem.fromJSON(JSON.parse(savedItem))
const restoredResult = EvaluationResult.fromJSON(JSON.parse(savedResult), { item: restoredItem })
```

`toJSON()` returns a detached object for inspection and JavaScript-only round trips.
`JSON.stringify()` can write a different integer outside JavaScript's safe integer range,
even when the original value is exactly representable, so use `toJSONString()` for portable
saved declarations. Public options and records use camelCase; arbitrary payload/metadata keys
are never renamed.

`EvaluationAPIError` exposes `status`, `code`, `detail`, `attr`, `errors`, `response`,
`retryAfter` (seconds), and `persistence`: `not_sent`, `rejected`, or `unknown`. Creation errors
also expose `submission`, which can be passed directly to `createExperiment` to reuse the ID
and start time. Error messages omit payloads and credentials. Structured details are explicit
accessors for callers; treat them as potentially sensitive when logging.

`uploadResults` takes a finite array of immutable `EvaluationResult` declarations. The whole
array is validated before I/O, then uploaded sequentially in requests of at most 1,000 items,
1,000 results, and 5 MiB of UTF-8 JSON. Memory usage is proportional to the supplied array, so
submit caller-sized batches. Operations on one experiment handle are serialized.

```ts
import { BulkUploadError } from '@posthog/ai/evaluations'

try {
  await experiment.uploadResults(results)
} catch (error) {
  if (!(error instanceof BulkUploadError)) throw error
  // Earlier chunks are acknowledged; this includes the failed, possibly committed chunk.
  // Persist or inspect this work before deciding when to retry.
  console.log(error.failedIndex, error.persistence)
  await experiment.uploadResults(error.pendingResults)
}
```

Exact replay preserves identities. Changed content for an existing identity conflicts. Ordinary
dataset writes, scorer writes, and experiment tag updates are not automatically replayed. Never
create a fresh ID merely because an acknowledgment was lost. `complete()` and `fail()` are explicit;
closing the client or cancelling a request does neither. Pass `{ signal }` as a network method's
request options, or within listing/snapshot options. Native cancellation propagates without a
retry and does not prove an in-flight write was unpersisted. Retain declarations for replay.

Cancelled creation rejects with `ExperimentCreationAbortedError`, a `DOMException` named
`AbortError` (or the original DOMException name, such as `TimeoutError`). Its `cause` is the
original cancellation reason, and `submission` is a defensive copy of the prepared creation
fields. Save that submission to replay with the same ID and start time. Each cancelled creation
has its own recovery data, including when several requests share one `AbortSignal`.

Omitted fields, explicit nulls, empty payloads, false, and zero remain distinct. `undefined`
omits a top-level optional option, but is rejected inside payload JSON. Payloads accept plain
JSON values without coercion, cycles, accessors, invalid Unicode, NUL characters, or non-finite
numbers. Maximum nesting is 32 containers; item payloads are limited to 1 MiB and result payloads
to 256 KiB, measured in UTF-8 bytes including their payload object.

Counts accept safe integer `number` values or nonnegative signed-64-bit `bigint`; large returned
counts remain `bigint`. Use a lossless JSON codec when persisting submissions or receipts containing
bigint counts. Numeric scores accept finite numbers; use `bigint` for integer inputs outside the
safe number range, which are accepted only when exactly representable as binary64. Unsafe integer
`number` score inputs are rejected because their original precision cannot be recovered. Bigints
are not accepted in arbitrary JSON payloads. An unrepresentable integer in returned dataset JSON
raises an invalid-response error rather than silently rounding it.
