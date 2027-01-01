---
title: "PostHog Node.js SDK 6.x"
sidebar: Docs
showTitle: true
contentMaxWidthClass: max-w-full
platformLogo: nodejs
tableOfContents:
  - value: "Getting started"
    url: getting-started
    depth: 0
  - value: "Setup"
    url: setup
    depth: 0
  - value: "Capture"
    url: capture
    depth: 0
  - value: "Identify"
    url: identify
    depth: 0
  - value: "Logs"
    url: logs
    depth: 0
  - value: "Traces"
    url: traces
    depth: 0
  - value: "Alias"
    url: alias
    depth: 0
  - value: "Capture AI"
    url: capture-ai
    depth: 0
  - value: "Capture exception"
    url: capture-exception
    depth: 0
  - value: "Debug"
    url: debug
    depth: 0
  - value: "Emails"
    url: emails
    depth: 0
  - value: "Flush"
    url: flush
    depth: 0
  - value: "Get feature flag"
    url: get-feature-flag
    depth: 0
  - value: "Get feature flag payload"
    url: get-feature-flag-payload
    depth: 0
  - value: "Get feature flag result"
    url: get-feature-flag-result
    depth: 0
  - value: "Get feature flags"
    url: get-feature-flags
    depth: 0
  - value: "Get feature flags and payloads"
    url: get-feature-flags-and-payloads
    depth: 0
  - value: "Evaluate flags"
    url: evaluate-flags
    depth: 0
  - value: "Group identify"
    url: group-identify
    depth: 0
  - value: "Is feature enabled"
    url: is-feature-enabled
    depth: 0
  - value: "Is opt out"
    url: is-opt-out
    depth: 0
  - value: "Opt in"
    url: opt-in
    depth: 0
  - value: "Register"
    url: register
    depth: 0
  - value: "Reload feature flags"
    url: reload-feature-flags
    depth: 0
  - value: "Set person properties"
    url: set-person-properties
    depth: 0
  - value: "Shutdown"
    url: shutdown
    depth: 0
  - value: "Unregister"
    url: unregister
    depth: 0
  - value: "Flag definition loader"
    url: flag-definition-loader
    depth: 0
  - value: "Remote config"
    url: remote-config
    depth: 0
  - value: "Workload identity"
    url: workload-identity
    depth: 0
  - value: "SDK utils"
    url: sdk-utils
    depth: 0
  - value: "Types"
    url: types
    depth: 0
---

## Getting started


The Node.js SDK runs on your server, on Node.js 22.22 or later.

To send your first event, install `posthog-node`, create one client with your project token and host from your [project settings](https://app.posthog.com/project/settings), and call `capture` with a `distinctId` and an event name.

The client queues events and sends them in batches, so call `shutdown` before your process exits, or the last events are lost.

### Install

```bash
npm install posthog-node@~6.0
```

### Initialize

```ts
import { PostHog } from 'posthog-node'

const client = new PostHog('<ph_project_api_key>', { host: 'https://us.i.posthog.com' })
```

### Capture an event

```ts
client.capture({ distinctId: 'user_123', event: 'signed_up', properties: { plan: 'pro' } })
```

### Shut down

Flush queued events before the process exits.

```ts
await client.shutdown()
```

### Share context across calls

Wrap a request or job in `withContext()` so telemetry inside shares user and session state across function calls and `await`. This is useful inside API route controller code, tagging each request's downstream calls with the same session, user, and other metadata.

```ts
await client.withContext(
  { distinctId: 'user_123', sessionId: '0190f6d2-7c1e-7b3a-9f5e-1c2d3e4f5a6b', properties: { plan: 'pro' } },
  async () => {
    // Other downstream calls
    client.capture({ event: 'order_placed' })
  }
)
```

#### Populate context in frameworks

Some frameworks can help you populate request context automatically from incoming headers:

- **Express.** Call `setupExpressRequestContext(client, app)` before your routes, and `setupExpressErrorHandler(client, app)` after them.
- **NestJS.** Register `PostHogInterceptor` from `posthog-node/nestjs` globally.
- **Hono and Fetch.** Wrap handlers with `posthogHonoMiddleware(client)` or `instrumentRequest(client, request, handler)`.

Calls inside `withContext()` inherit these fields by telemetry type:

| Telemetry                                                                                        | Inherited from context                                                                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Events and exceptions                                                                            | `distinctId`, `sessionId` (`$session_id`, except `groupIdentify`), `properties`, `options` |
| Logs and spans                                                                                   | `distinctId`, `sessionId`                                                                  |
| Feature flags (`evaluateFlags`, `getAllFlags`, `getAllFlagsAndPayloads`, `getFeatureFlagResult`) | `distinctId` when omitted                                                                  |

Tracing headers are untrusted client data, never authentication. Pass an authenticated `distinctId` explicitly for authorization or sensitive decisions.

### Flush in short-lived runtimes

Serverless Node runtimes (AWS Lambda, Vercel Functions) can freeze as soon as a handler returns. Reuse a module-scope client across calls and await `client.flush()` before returning, or pass `waitUntil` in `PostHogOptions`.

`flush()` has no overall timeout and never rejects, so race it against your remaining handler time. Save `shutdown()` for process exit, since it tears down flag polling, exception autocapture, and email sending.

On Cloudflare Workers and edge runtimes (`posthog-node/edge`), create a client per request with `flushAt: 1`, `flushInterval: 0`, and `waitUntil: ctx.waitUntil.bind(ctx)`. The edge entrypoint has no `AsyncLocalStorage`, so `withContext()` doesn't propagate IDs and `withSpan()` doesn't nest across `await`. Pass `distinctId` and `{ parent: span }` explicitly instead.

### Handle background errors

Background batching, flag polling, and remote config calls never throw into your request path. Listen on the `'error'` event to catch `CaptureError`, `RemoteConfigPayloadError`, and network failures:

```ts
client.on('error', (err) => {
  console.error('PostHog error:', err)
})
```

## Setup

### `new PostHog(...)`

> **new PostHog**(`apiKey`, `options?`): `PostHog`

Create a `PostHog` server client (`import { PostHog } from 'posthog-node'`).

Keep one client for your server's lifetime and call `await client.shutdown()` on exit. For serverless handlers, reuse a module-scope client and call `await client.flush()`, or pass `waitUntil` in `PostHogOptions`.

Passing an empty `apiKey` or a `phx_...` personal API key logs one error and disables the client (`isDisabled === true`). Passing a `phc_...` project token as `secretKey` throws an `Error`.

#### Know what to await

| Call | Methods | Reach for it when |
| --- | --- | --- |
| Don't `await` | `capture`, `captureAi`, `identify`, `alias`, `groupIdentify`, `setPersonProperties`, `unsetPersonProperties`, `captureException`, `captureLog`, `logger.*` | Queueing telemetry in memory on the request path without waiting on HTTP |
| `await` | `captureImmediate`, `captureAiImmediate`, `identifyImmediate`, `aliasImmediate`, `groupIdentifyImmediate`, `captureExceptionImmediate` | Waiting for an upload attempt to finish before a short-lived handler exits |
| `await` | `evaluateFlags`, `getFeatureFlagResult`, `getAllFlags`, `getAllFlagsAndPayloads`, `getRemoteConfigPayload`, `flush`, `shutdown`, `reloadFeatureFlags`, `waitForLocalEvaluationReady` | Reading flags, remote config, or draining queues |
| `await` (`{ data, error }`) | `emails.send`, `emails.get`, `emails.setPreferences` | Sending transactional email or updating preferences (never rejects) |

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `apiKey` | `string` | Your PostHog project API key (`phc_...`) |
| `options?` | `PostHogOptions` | Configuration options for the client |

#### Returns

`PostHog`

#### Examples

```ts
// Basic initialization
import { PostHog } from 'posthog-node'

const client = new PostHog('<ph_project_api_key>', {
  host: 'https://us.i.posthog.com',
})
```

```ts
// With a secret key (Project Secret API Key or Personal API Key) for local evaluation and emails
const client = new PostHog('<ph_project_api_key>', {
  host: 'https://us.i.posthog.com',
  secretKey: 'phs_...',
})
```

```ts
// With workload identity for local evaluation: no stored secret key
import { PostHog, fileSubjectToken } from 'posthog-node'

const client = new PostHog('<ph_project_api_key>', {
  host: 'https://us.i.posthog.com',
  workloadIdentity: {
    projectId: 12345,
    subjectToken: fileSubjectToken('/var/run/secrets/posthog/token'),
  },
})
```

## Capture

### `PostHog.capture`

> **capture**(`props`): `void`

Queue an event in memory to send asynchronously without blocking the caller.

Events with a `distinctId` (explicit or from `withContext()`) create or update person profiles by default unless `options.process_person_profile` is `false` on the call, in `withContext()`, or via `registerOptions()`. Pass `$set` and `$set_once` inside `properties` to set person properties, pass `groups` (such as `{ company: 'acme' }`) to link groups, or send `event: '$pageview'` with `$current_url` for backend-only pageviews.

Omitting `distinctId` outside an identified context generates a UUIDv7 and sends a personless event (`options: { process_person_profile: false }`). Pass `options: { process_person_profile: false }` to send a personless event for a known `distinctId`.

Pass `flags` from `evaluateFlags()` to attach evaluated flags without extra requests. Use `captureException()` instead of `capture({ event: '$exception' })`, and don't mix `capture()` with `captureImmediate()` when event order matters.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | The event payload |

#### Returns

`void`

void

#### Examples

```ts
// Basic capture with person properties and groups
client.capture({
  distinctId: 'user_123',
  event: 'movie_played',
  properties: {
    movie_id: '123',
    $set: { name: 'Max Hedgehog' },
    $set_once: { initial_url: '/blog' },
  },
  groups: { company: 'acme' },
})
```

```ts
// Personless event for a known user
client.capture({
  distinctId: 'user_123',
  event: 'background_job',
  options: { process_person_profile: false },
})
```

### `PostHog.captureImmediate`

> **captureImmediate**(`props`): `Promise`\<`void`\>

Send an event immediately and wait for the HTTP send attempt to settle.

Use in short-lived runtimes where the process can freeze before a background flush. Follows the same `distinctId`, person-profile, `properties`, `groups`, and `flags` rules as `capture()`, and shouldn't be mixed with queued `capture()` calls when order matters.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | The event payload |

#### Returns

`Promise`\<`void`\>

Promise that resolves when the send attempt completes

#### Examples

```ts
// Basic immediate capture
await client.captureImmediate({
  distinctId: 'user_123',
  event: 'button_clicked',
  properties: { button_color: 'red' },
})
```

```ts
// With an evaluated flags snapshot
const flags = await client.evaluateFlags('user_123')
await client.captureImmediate({
  distinctId: 'user_123',
  event: 'user_action',
  flags,
})
```

```ts
// Personless immediate capture
await client.captureImmediate({
  distinctId: 'user_123',
  event: 'webhook_received',
  options: { process_person_profile: false },
})
```

### `CaptureError`

Surfaced on the client error channel whenever a capture batch did not
fully deliver: some events were `drop`ped, some `retry` events outlived the
attempt budget, or the batch hit a terminal transport/HTTP/parse failure.

A 2xx with drops is still a partial failure and is reported here — a
successful HTTP status does not mean every event was accepted.

#### Extends

- `Error`

#### Constructors

##### Constructor

> **new CaptureError**(`options`): `CaptureError`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | `CaptureErrorParams` |

###### Returns

`CaptureError`

#### Properties

| Property | Modifier | Type | Overrides |
| ------ | ------ | ------ | ------ |
| <a id="cause"></a> `cause?` | `public` | `unknown` | `Error.cause` |
| <a id="drops"></a> `drops` | `readonly` | `CaptureDroppedEvent`[] | - |
| <a id="endpoint"></a> `endpoint` | `readonly` | `CaptureEndpoint` | - |
| <a id="name"></a> `name` | `public` | `string` | `Error.name` |
| <a id="requestid"></a> `requestId` | `readonly` | `string` | - |
| <a id="retryexhausted"></a> `retryExhausted` | `readonly` | `string`[] | - |

## Identify

### `PostHog.identify`

> **identify**(`data`): `void`

Queue an `$identify` event setting person properties for `distinctId`.

Use the same `distinctId` your frontend passes to `posthog.identify()` so server events, session replays, error tracking, and traces link to one person. Server `identify()` holds no ambient anonymous ID and only merges one when `$anon_distinct_id` is passed in `properties`.

Prefer `$set` or `$set_once` on `capture()` (or `setPersonProperties()`) when you only need to update properties without linking an anonymous ID.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `IdentifyMessage` | The identify payload containing `distinctId` and `properties` |

#### Returns

`void`

#### Examples

```ts
// Basic identify with properties
client.identify({
  distinctId: 'user_123',
  properties: {
    name: 'John Doe',
    email: 'john@example.com',
    plan: 'premium',
  },
})
```

```ts
// Using $set, $set_once, and $anon_distinct_id
client.identify({
  distinctId: 'user_123',
  properties: {
    $set: { name: 'John Doe', email: 'john@example.com' },
    $set_once: { first_login: new Date().toISOString() },
    $anon_distinct_id: 'anonymous_user_456',
  },
})
```

### `PostHog.identifyImmediate`

> **identifyImmediate**(`data`): `Promise`\<`void`\>

Send an `$identify` event immediately and wait for the HTTP send attempt to settle.

Use in short-lived runtimes where the process can freeze before a background flush. Follows the same `distinctId` matching and `$anon_distinct_id` rules as `identify()`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `IdentifyMessage` | The identify payload containing `distinctId` and `properties` |

#### Returns

`Promise`\<`void`\>

Promise that resolves when the identify call settles

#### Example

```ts
// Basic immediate identify
await client.identifyImmediate({
  distinctId: 'user_123',
  properties: {
    name: 'John Doe',
    email: 'john@example.com',
  },
})
```

## Logs

### `PostHog.logger`

> **get** **logger**(): `Logger`

Per-level logger: `client.logger.info('message', { attributes })`. Equivalent to
`captureLog` at the matching severity.

##### Example

```ts
client.logger.info('checkout completed', { order_id: 'ord_789' })
client.logger.error('payment failed', { code: 'E001' })
```

##### Returns

`Logger`

### `PostHog.captureLog`

> **captureLog**(`options`): `void`

Captures one structured log record to PostHog Logs. Attaches the active span's
ids and the `withContext` person and session unless the options set their own.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | `CaptureLogOptions` |

#### Returns

`void`

#### Example

```ts
client.captureLog({ body: 'payment failed', level: 'error', attributes: { code: 'E001' } })
```

## Traces

### `PostHog.getActiveSpan`

> **getActiveSpan**(): `Span` \| `null`

**`Experimental`**

The span currently active on this async execution path, or `null` outside
any `withSpan` callback.

On the edge build this returns `null` after an `await`, because the active
span is tracked synchronously there.

 Subject to change in a minor release.

#### Returns

`Span` \| `null`

#### Example

```ts
// Propagate the trace to another service
const traceparent = posthog.getActiveSpan()?.traceparent()
await fetch(url, { headers: traceparent ? { traceparent } : {} })
```

### `PostHog.startSpan`

> **startSpan**(`name`, `options?`): `Span`

**`Experimental`**

Starts a span without making it active — for work that can't wrap a
callback. Prefer `withSpan`, which ends the span for you.

Always returns a handle, so calling code never has to branch: when the
`traces` option is absent, the SDK is disabled, or the user has opted out,
the handle is inert and nothing is exported. An inert handle given a
`parent` header still returns it from `traceparent()`, so a service with
tracing off passes a distributed trace through instead of severing it.

 Subject to change in a minor release.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `options?` | `StartSpanOptions` |

#### Returns

`Span`

#### Example

```ts
const span = posthog.startSpan('checkout', { attributes: { plan: 'pro' } })
span.setAttribute('cart.items', 3)
span.end()
```

### `PostHog.withSpan`

> **withSpan**\<`T`\>(`name`, `fn`): `T`

**`Experimental`**

Runs a callback with a span active for its duration and ends the span for
you — at return for a sync callback, at settle for an async one. Takes an
optional `StartSpanOptions` between the name and the callback:
`withSpan(name, fn)` or `withSpan(name, options, fn)`.

Spans started inside the callback nest under it automatically. If the
callback throws or rejects, the span records the exception and the original
error is rethrown unchanged. A callback that ends the span itself gets the
rethrow but not the recording, since the span is already exported by then.

Spans nest across `await` only on the Node runtime, which tracks the active
span with `AsyncLocalStorage`. The edge build restores the active span when
the callback returns its promise, so spans started after an `await` there
begin a new trace.

 Subject to change in a minor release.

##### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-1"></a> `T` |

##### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `fn` | (`span`) => `T` |

##### Returns

`T`

##### Example

```ts
await posthog.withSpan('POST /checkout', { parent: req.get('traceparent') }, async (span) => {
  span.setAttribute('plan', user.plan)
  return processOrder()
})
```

#### Call Signature

> **withSpan**\<`T`\>(`name`, `options`, `fn`): `T`

**`Experimental`**

Runs a callback with a span active for its duration and ends the span for
you — at return for a sync callback, at settle for an async one. Takes an
optional `StartSpanOptions` between the name and the callback:
`withSpan(name, fn)` or `withSpan(name, options, fn)`.

Spans started inside the callback nest under it automatically. If the
callback throws or rejects, the span records the exception and the original
error is rethrown unchanged. A callback that ends the span itself gets the
rethrow but not the recording, since the span is already exported by then.

Spans nest across `await` only on the Node runtime, which tracks the active
span with `AsyncLocalStorage`. The edge build restores the active span when
the callback returns its promise, so spans started after an `await` there
begin a new trace.

 Subject to change in a minor release.

##### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-2"></a> `T` |

##### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `options` | `StartSpanOptions` |
| `fn` | (`span`) => `T` |

##### Returns

`T`

##### Example

```ts
await posthog.withSpan('POST /checkout', { parent: req.get('traceparent') }, async (span) => {
  span.setAttribute('plan', user.plan)
  return processOrder()
})
```

### `enrichCurrentSpan`

> **enrichCurrentSpan**(`client`): `void`

Notify installed `PostHogContextSpanProcessor` instances after request IDs become available.

This helper doesn't load OpenTelemetry, so it's a no-op unless you register `PostHogContextSpanProcessor` from `posthog-node/otel`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `client` | `PostHogBackendClient` |

#### Returns

`void`

### `instrumentRequest`

> **instrumentRequest**(`posthog`, `request`, `handler`, `options?`): `Promise`\<`Response`\>

**`Experimental`**

Instruments one request on the fetch API (`Request` in, `Response` out): Hono, Bun, Deno, Next route
handlers, Cloudflare Workers, and anything else that works that way.

- reads `x-posthog-session-id` / `x-posthog-distinct-id` (or the posthog-js cookie when `readPostHogCookie` is on)
  and runs the handler inside `withContext`, so events and spans carry the person and the replay
- opens a `server` span continuing an inbound `traceparent`, named `METHOD route` once the route is known
- marks 5xx responses and thrown errors as span errors (the error is rethrown)
- records `http.server.request.duration` (seconds histogram) and `http.server.request.count`,
  by method, route and status code, and hands their flush to the `waitUntil` client option when set

The request context (session and distinct ID on events and spans) needs `withContext`, which the edge
entrypoint (Cloudflare Workers, Vercel Edge) does not support: there the span and metrics are still recorded,
but captures inside the handler do not pick up the request's IDs. Pass them explicitly on that runtime.

 Subject to change in a minor release.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `posthog` | `PostHogForRequests` |
| `request` | `Request` |
| `handler` | () => `Response` \| `Promise`\<`Response`\> |
| `options?` | `InstrumentRequestOptions` |

#### Returns

`Promise`\<`Response`\>

#### Example

```ts
export default {
  fetch: (request: Request) => instrumentRequest(posthog, request, () => app.fetch(request)),
}
```

### `posthogHonoMiddleware`

> **posthogHonoMiddleware**(`posthog`, `options?`): (`c`, `next`) => `Promise`\<`void`\>

**`Experimental`**

Hono middleware that instruments every request. See instrumentRequest. The span is named after
the matched route (`GET /api/users/:id`), and a thrown error is recorded as a 500.

 Subject to change in a minor release.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `posthog` | `PostHogForRequests` |
| `options?` | `Omit`\<`InstrumentRequestOptions`, `"getRoute"`\> |

#### Returns

(`c`, `next`) => `Promise`\<`void`\>

#### Example

```ts
app.use('*', posthogHonoMiddleware(posthog))
```

### `PostHogContextSpanProcessor`

OpenTelemetry `SpanProcessor` that stamps `posthogDistinctId` and `sessionId` from the active PostHog context onto recording spans and the nearest enclosing `SERVER` span.

Requires `@opentelemetry/api` (`^1.2.0`) as an optional peer dependency. Skips spans when the client is disabled or opted out.

#### Example

```ts
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base'
import { PostHog } from 'posthog-node'
import { PostHogContextSpanProcessor } from 'posthog-node/otel'

const posthog = new PostHog('<ph_project_api_key>', { host: 'https://us.i.posthog.com' })
const provider = new BasicTracerProvider({ spanProcessors: [new PostHogContextSpanProcessor(posthog)] })
```

#### Constructors

##### Constructor

> **new PostHogContextSpanProcessor**(`posthog`): `PostHogContextSpanProcessor`

Create a span processor bound to one PostHog client instance.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `posthog` | `PostHogBackendClient` | Client whose active request context populates span attributes |

###### Returns

`PostHogContextSpanProcessor`

#### Methods

##### forceFlush()

> **forceFlush**(): `Promise`\<`void`\>

###### Returns

`Promise`\<`void`\>

##### onEnd()

> **onEnd**(): `void`

###### Returns

`void`

##### onStart()

> **onStart**(`span`, `parentContext?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `span` | `Span` |
| `parentContext?` | `Context` |

###### Returns

`void`

##### shutdown()

> **shutdown**(): `Promise`\<`void`\>

###### Returns

`Promise`\<`void`\>

## Alias

### `PostHog.alias`

> **alias**(`data`): `void`

Queue a `$create_alias` event linking `alias` (the previous or secondary ID) to `distinctId` (the primary user ID).

`distinctId` falls back to `withContext()` when blank, while `alias` never reads from context or `register()`. Never alias to shared placeholder values such as `'anonymous'` or `'null'`. Frontend `posthog.identify()` already links anonymous users, so backend `alias()` is mainly for backend-only flows.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | \{ `alias`: `string`; `disableGeoip?`: `boolean`; `distinctId`: `string`; `options?`: `V1EventOptions`; \} | Primary `distinctId`, previous `alias`, and optional flags or options |
| `data.alias` | `string` | - |
| `data.disableGeoip?` | `boolean` | - |
| `data.distinctId` | `string` | - |
| `data.options?` | `V1EventOptions` | - |

#### Returns

`void`

#### Example

```ts
// Link an anonymous user ID to a primary user ID
client.alias({
  distinctId: 'user_456',
  alias: 'anonymous_123',
})
```

### `PostHog.aliasImmediate`

> **aliasImmediate**(`data`): `Promise`\<`void`\>

Send a `$create_alias` event immediately to link `alias` to `distinctId`.

Follows the same ID precedence and placeholder warnings as `alias()`. Use in short-lived runtimes where the process can freeze before a background flush.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | \{ `alias`: `string`; `disableGeoip?`: `boolean`; `distinctId`: `string`; `options?`: `V1EventOptions`; \} | Primary `distinctId`, previous `alias`, and optional flags or options |
| `data.alias` | `string` | - |
| `data.disableGeoip?` | `boolean` | - |
| `data.distinctId` | `string` | - |
| `data.options?` | `V1EventOptions` | - |

#### Returns

`Promise`\<`void`\>

Promise that resolves when the alias call settles

#### Example

```ts
// Link an anonymous user ID to a primary user ID immediately
await client.aliasImmediate({
  distinctId: 'user_456',
  alias: 'anonymous_123',
})
```

## Capture AI

### `PostHog.captureAi`

> **captureAi**(`props`): `string` \| `undefined`

Capture an AI event on the dedicated AI capture endpoint.

Beta: the signature is stable; operational limits (per-event size cap,
batching, endpoint) may change without notice. Delivery is async. The
payload is sent as given, except that an event whose properties exceed the
per-event size cap is sent without its content properties.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | The event properties |

#### Returns

`string` \| `undefined`

The event UUID, or `undefined` when the client is disabled

### `PostHog.captureAiImmediate`

> **captureAiImmediate**(`props`): `Promise`\<`string` \| `undefined`\>

Capture an AI event on the dedicated AI capture endpoint, resolving after
the send completes. Use in short-lived processes (serverless) where the
runtime may freeze before a background flush runs.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | The event properties |

#### Returns

`Promise`\<`string` \| `undefined`\>

The event UUID, or `undefined` when the client is disabled

## Capture exception

### `PostHog.captureException`

> **captureException**(`error`, `options?`): `void`

Capture an error exception as an event.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `error` | `unknown` | The error to capture |
| `options?` | `CaptureExceptionOptions` | Optional distinct id, properties, options, uuid, flags snapshot and level |

#### Returns

`void`

#### Remarks

The 5.x positional form `captureException(error, distinctId, properties, uuid, flags)` still
works in 6.x but logs a deprecation error once per process, and will be removed in the next
major version.

#### Examples

```ts
// Capture an error with user ID
try {
  // Some risky operation
  riskyOperation()
} catch (error) {
  client.captureException(error, { distinctId: 'user_123' })
}
```

```ts
// Capture with additional properties and a level
try {
  apiCall()
} catch (error) {
  client.captureException(error, {
    distinctId: 'user_123',
    properties: { endpoint: '/api/users', method: 'POST', status_code: 500 },
    level: 'warning',
  })
}
```

### `PostHog.captureExceptionImmediate`

> **captureExceptionImmediate**(`error`, `options?`): `Promise`\<`void`\>

Capture an error exception as an event immediately (synchronously).

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `error` | `unknown` | The error to capture |
| `options?` | `CaptureExceptionOptions` | Optional distinct id, properties, options, uuid, flags snapshot and level |

#### Returns

`Promise`\<`void`\>

Promise that resolves when the error is captured

#### Remarks

The 5.x positional form `captureExceptionImmediate(error, distinctId, properties, flags)` still
works in 6.x but logs a deprecation error once per process, and will be removed in the next
major version.

#### Examples

```ts
// Capture an error immediately with user ID
try {
  // Some risky operation
  riskyOperation()
} catch (error) {
  await client.captureExceptionImmediate(error, { distinctId: 'user_123' })
}
```

```ts
// Capture with additional properties
try {
  apiCall()
} catch (error) {
  await client.captureExceptionImmediate(error, {
    distinctId: 'user_123',
    properties: { endpoint: '/api/users', method: 'POST', status_code: 500 },
  })
}
```

### `PostHogSentryIntegration`

Class-based Sentry integration.

#### Deprecated

This integration is deprecated and will be removed in a future major version. Use PostHog Error Tracking for Node instead:
https://posthog.com/docs/error-tracking/installation/node

#### Implements

- `_SentryIntegrationClass`

#### Constructors

##### Constructor

> **new PostHogSentryIntegration**(`_posthog`, `organization?`, `prefix?`, `severityAllowList?`, `sendExceptionsToPostHog?`): `PostHogSentryIntegration`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `_posthog` | `PostHogBackendClient` |
| `organization?` | `string` |
| `prefix?` | `string` |
| `severityAllowList?` | (`"fatal"` \| `"error"` \| `"warning"` \| `"log"` \| `"info"` \| `"debug"`)[] \| `"*"` |
| `sendExceptionsToPostHog?` | `boolean` |

###### Returns

`PostHogSentryIntegration`

#### Properties

| Property | Modifier | Type | Default value |
| ------ | ------ | ------ | ------ |
| <a id="name-2"></a> ~~`name`~~ | `public readonly` | `"posthog-node"` | `NAME` |
| <a id="setuponce"></a> ~~`setupOnce`~~ | `public` | (`addGlobalEventProcessor`, `getCurrentHub`) => `void` | `undefined` |
| <a id="posthog_id_tag"></a> ~~`POSTHOG_ID_TAG`~~ | `public static readonly` | `"posthog_distinct_id"` | `'posthog_distinct_id'` |

### `createReactRouterErrorHandler`

> **createReactRouterErrorHandler**\<`A`\>(`posthog`, `options?`): (`error`, `args`) => `Promise`\<`void`\>

**`Experimental`**

Returns a React Router `handleError` that captures server errors (loaders, actions, middleware, resource routes,
server rendering) with the request's person, session and request properties. It reports the page URL even for the
`.data` requests of client navigations, never the query string. It skips aborted requests and the 404 and 405
responses the router produces itself, and captures the error inside a `data(error, init)` a middleware threw. The
event is marked unhandled, with the `middleware` mechanism and `$exception_source: 'react_router.handle_error'`.

IDs set with `withContext` (in a middleware, for example) win. Otherwise, linking page loads to the browser's person
and session reads the posthog-js cookie, which needs the client's `readPostHogCookie: true`, and requests with
`x-posthog-*` tracing headers link without it. An anonymous visitor's exceptions carry their anonymous distinct ID and
stay personless. When the visitor's consent cookie opts out, the event keeps no person, session, device, user agent
or IP.

Errors raised while streaming, after the shell was sent, skip `handleError` and reach the `onError` of the React
stream in `entry.server.tsx`; call the same handler there. An error object is captured once per request, however
many hooks or handlers see it.

The returned handler resolves once the event is queued. On a serverless host, pass the platform's `waitUntil` as the
client's `waitUntil` option. On Cloudflare Workers, create the client and the handler per request, with the request's
`ctx.waitUntil`: a client kept across requests in a Workers isolate delivers only the first request's events.

 Subject to change in a minor release.

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-a-1"></a> `A` *extends* `ReactRouterErrorArgs` | `ReactRouterErrorArgs` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `posthog` | `PostHogBackendClient` |
| `options?` | `ReactRouterErrorHandlerOptions`\<`A`\> |

#### Returns

(`error`, `args`) => `Promise`\<`void`\>

#### Example

```ts
// app/entry.server.tsx
const posthog = new PostHog('<ph_project_token>', { host: '<ph_client_api_host>', readPostHogCookie: true })

export const handleError = createReactRouterErrorHandler(posthog)

// In handleRequest, in the renderToPipeableStream options:
onError(error: unknown) {
  responseStatusCode = 500
  if (shellRendered && !request.signal.aborted) {
    void handleError(error, { request })
  }
},
```

### `sentryIntegration`

> **sentryIntegration**(`_posthog`, `options?`): `_SentryIntegration`

Creates the function-based Sentry integration.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `_posthog` | `PostHogBackendClient` |
| `options?` | `SentryIntegrationOptions` |

#### Returns

`_SentryIntegration`

#### Deprecated

This integration is deprecated and will be removed in a future major version. Use PostHog Error Tracking for Node instead:
https://posthog.com/docs/error-tracking/installation/node

### `setupExpressErrorHandler`

> **setupExpressErrorHandler**(`_posthog`, `app`): `void`

Register Express error-handling middleware after your routes to capture unhandled exceptions.

Attaches request context, `$response_status_code`, and `$session_id`, skips errors already captured by process autocapture, and forwards each error to `next(error)`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `_posthog` | `PostHogBackendClient` | PostHog client instance |
| `app` | \{ `use`: (`middleware`) => `unknown`; \} | Express app with `.use()` |
| `app.use` | (`middleware`) => `unknown` | - |

#### Returns

`void`

## Debug

### `PostHog.isDebug`

> **get** **isDebug**(): `boolean`

Checks whether debug logging is enabled on this client.

##### Example

```ts
if (client.isDebug) {
  console.log('PostHog debug logging is active')
}
```

##### Returns

`boolean`

`true` when debug logging is active

### `PostHog.debug`

> **debug**(`enabled?`): `void`

Enable or disable debug logging.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `enabled?` | `boolean` | `true` | Whether to enable debug logging |

#### Returns

`void`

#### Examples

```ts
// Enable debug logging
client.debug(true)
```

```ts
// Disable debug logging
client.debug(false)
```

## Emails

### `PostHog.emails`

> **get** **emails**(): `Emails`

Send transactional email from PostHog templates or inline code, read send status, and update topic preferences.

- **Credentials and scopes.** Needs `secretKey` (`phs_...`). `send` needs `transactional_email:write`, `get` needs `transactional_email:read` or `transactional_email:write`, `setPreferences` needs `messaging_preference:write`, and `hog_flow:write` keys cover all three. Set `enableLocalEvaluation: false` when the key is only for email.
- **Routing and retries.** Requests go to `appHost`, or the PostHog Cloud app host for `host`. Configure `emailRequestTimeoutMs` and `emailRequestMaxRetries` per client.
- **Result handling.** `send`, `get`, and `setPreferences` resolve to `{ data, error }` and never reject. `data.id` is the queued email's ID for `get`.
- **Lifecycle.** A disabled client returns `client_disabled`, and a shut-down client returns `client_closed`.

##### Example

```ts
const client = new PostHog('phc_...', { secretKey: 'phs_...', host: 'https://eu.i.posthog.com' })
const { data, error } = await client.emails.send({
  to: 'user@example.com',
  templateKey: 'welcome',
  subject: 'Welcome to Acme',
  html: '<p>Hi Ada, welcome to Acme.</p>',
  distinctId: 'user_123',
  idempotencyKey: 'welcome:user_123',
})
if (error) {
  console.error(error.code, error.message)
} else {
  const status = await client.emails.get(data.id) // later, for example from a job
}

// From a preference center: opt out of one topic, keep the rest
await client.emails.setPreferences({ to: 'user@example.com', topics: { newsletter: false } })
```

##### Returns

`Emails`

#### Description

The `posthog.emails` API: sends transactional email from PostHog templates or from content
your code rendered, reads send status, and sets topic preferences. Needs `secretKey`.

### `EmailError`

PostHog refused an email call, or the client could not tell whether it succeeded.

Branch on `code`, PostHog's stable error code, or on `name`, a coarse category of the
failure. The message never contains the secret key or the request body.

#### Extends

- `Error`

#### Constructors

##### Constructor

> **new EmailError**(`params`): `EmailError`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `params` | `EmailErrorParams` |

###### Returns

`EmailError`

#### Properties

| Property | Modifier | Type | Description | Overrides |
| ------ | ------ | ------ | ------ | ------ |
| <a id="code"></a> `code` | `readonly` | `string` | PostHog's error code, such as `quota_limited`, or an SDK code, such as `network_error`, `missing_secret_key`, `missing_app_host`, `client_disabled` or `client_closed`. | - |
| <a id="docsurl"></a> `docsUrl?` | `readonly` | `string` | A docs page about the error, when PostHog sent one. | - |
| <a id="field"></a> `field?` | `readonly` | `string` | The request field the error is about, when PostHog named one. | - |
| <a id="fix"></a> `fix?` | `readonly` | `string` | What to change before you call again, when PostHog or the client said. | - |
| <a id="messageid"></a> `messageId?` | `readonly` | `string` | The message ID of an email PostHog accepted although the call failed, such as an unconfirmed scheduled send. | - |
| <a id="name-1"></a> `name` | `public` | `EmailErrorName` | A coarse category of the failure, such as `rate_limit_exceeded`. | `Error.name` |
| <a id="results"></a> `results?` | `readonly` | `BatchEmailRecipientResult`[] | Only from `emails.batch()`, once it sent its request: what happened to each recipient, in the order you passed them. Each is `failed` when PostHog refused the request, or `unconfirmed` when PostHog may have queued it, such as when a retry was refused after an earlier attempt wasn't confirmed. | - |
| <a id="retryafterms"></a> `retryAfterMs?` | `readonly` | `number` | How long PostHog asked the client to wait before it sends again, in milliseconds. | - |
| <a id="statuscode"></a> `statusCode?` | `readonly` | `number` | The HTTP status, when PostHog or its file storage answered. | - |
| <a id="why"></a> `why?` | `readonly` | `string` | Why PostHog or the client refused the call, when PostHog or the client said. | - |

### `EmailErrorName`

> **EmailErrorName** = `"validation_error"` \| `"missing_api_key"` \| `"invalid_permission"` \| `"not_found"` \| `"concurrent_idempotent_requests"` \| `"invalid_idempotent_request"` \| `"rate_limit_exceeded"` \| `"monthly_quota_exceeded"` \| `"service_unavailable"` \| `"application_error"`

A coarse category of the failure, for code that branches on the kind of failure rather than the exact `code`.

### `EmailErrorParams`

| Property | Type |
| ------ | ------ |
| <a id="property-cause"></a> `cause?` | `unknown` |
| <a id="property-code"></a> `code` | `string` |
| <a id="property-docsurl"></a> `docsUrl?` | `string` |
| <a id="property-field"></a> `field?` | `string` |
| <a id="property-fix"></a> `fix?` | `string` |
| <a id="property-message"></a> `message` | `string` |
| <a id="property-messageid"></a> `messageId?` | `string` |
| <a id="property-results"></a> `results?` | `BatchEmailRecipientResult`[] |
| <a id="property-retryafterms"></a> `retryAfterMs?` | `number` |
| <a id="property-statuscode"></a> `statusCode?` | `number` |
| <a id="property-why"></a> `why?` | `string` |

### `Emails`

The `posthog.emails` API: sends transactional email from PostHog email templates or from
content your code rendered, reads the status of each email it sent, and sets a recipient's
topic preferences.

#### Methods

##### batch()

> **batch**(`email`, `recipients`): `Promise`\<`BatchEmailResponse`\>

Queue one email per recipient, from one transactional email template or one piece of content from your code.

A batch takes at most 100 recipients and sends them in one request. More than 100 recipients is an error before
anything is sent. Network errors, rate limits, an in-flight idempotency key and an unavailable service are retried
with the same idempotency keys, so a retry queues no second email. When the client shuts down, a batch waiting to retry ends at once with `client_closed` and sends no retry. A request already sent runs to its answer or its timeout, so pass your own `idempotencyKey` for each recipient when the process may exit mid-batch. PostHog refuses a batch over its size limits with
`content_too_large`, and the status says which kind: with 413 (also when the 413 carries no code, such as a
proxy's page) the batch is too large for PostHog to send at once,
so split the recipients into smaller batches, or, for one recipient, send a smaller email; with 400 the content
or `templateData` that every recipient shares is too large for a batch, so send those emails one at a time with
`emails.send()`. That advice holds for `failed` recipients only: when an earlier attempt wasn't confirmed, the
recipients are `unconfirmed`, so send them again with the same `idempotencyKey`s, not split or one at a time
with new keys, and read each recipient's result. Each attempt waits for PostHog's answer as long as a send does: the client's
`emailRequestTimeoutMs`, 15 seconds by default.

Resolves to `{ data, error }` and does not reject. `data.results` says what happened to each recipient: a refused
recipient doesn't fail the batch. When PostHog refuses the whole request or doesn't answer it, `error.results`
says what happened to each recipient, and an `unconfirmed` one says how to send it again safely.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `email` | `BatchEmailOptions` |
| `recipients` | `BatchEmailRecipient`[] |

###### Returns

`Promise`\<`BatchEmailResponse`\>

##### get()

> **get**(`id`): `Promise`\<`GetEmailResponse`\>

Read the status of an email that `send()` queued, for 30 days after the send. Needs
posthog-node 5.61.0 or later.

Resolves to `{ data, error }` and does not reject. `data` is an `EmailStatus`: `id`, `status`,
`createdAt`, `statusAt` and `reason`. The error code is `not_found` when no email of this
project has the ID, when the email is older than 30 days, or for a few seconds after the send.
The client doesn't retry `not_found`, so right after a send, wait a few seconds and call again
before you treat the email as missing. Network errors, rate limits and an unavailable service
are retried.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `id` | `string` |

###### Returns

`Promise`\<`GetEmailResponse`\>

##### send()

> **send**(`options`): `Promise`\<`SendEmailResponse`\>

Queue one email, from a transactional email template or from content your code rendered.

Resolves to `{ data, error }` and does not reject. `data` means PostHog queued the email,
not that it was delivered. `error` is an `EmailError`: branch on its `code`.

The client retries a network error, a 429 rate limit (not `quota_limited` or `upload_quota_exceeded`),
a 409 `idempotency_key_in_flight`, a 503, and a failed attachment upload with a 429 or 5xx. It
retries each request up to the send's `maxRetries` or the client's `emailRequestMaxRetries` times
(default 2), so a send with attachments can retry more times overall. Every retry of the send
carries the same idempotency key. It waits about 1 second, then 2, doubling up to 30 seconds, or
longer when the `Retry-After` header asks. When `Retry-After` asks for more than 30 seconds, it
returns the error at once. Each request times out after `emailRequestTimeoutMs` (default 15000).

A `network_error` or a 503 doesn't mean the email failed: PostHog may have queued it. Retry with
the same `idempotencyKey` (pass your own, such as `welcome:user_123`, so a retry outside this
call can reuse it), and don't resend it through another email provider.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | `SendEmailOptions` |

###### Returns

`Promise`\<`SendEmailResponse`\>

##### setPreferences()

> **setPreferences**(`options`): `Promise`\<`SetEmailPreferencesResponse`\>

Opt one recipient out of topics, or back in, in one request. PostHog saves the whole change at once. The same
change twice ends the same, but a retry that lands after a newer change for the same recipient undoes that
change. A failed call may still have saved the change. Workflows sends skip a marketing topic the recipient
opted out of. Needs posthog-node 5.70.0 or later.

Resolves to `{ data, error }` and does not reject. The error code is `unknown_topic` when a topic key names no
topic of the project, and nothing is saved. A plain `not_found` means the PostHog instance has no preferences
API yet. Network errors, rate limits and an unavailable service are retried.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | `SetEmailPreferencesOptions` |

###### Returns

`Promise`\<`SetEmailPreferencesResponse`\>

### `SendEmailOptions`

> **SendEmailOptions** = `SendTemplateEmailOptions` \| `SendCodeEmailOptions`

Options for `posthog.emails.send()`: a template made in PostHog (`templateId`), or content from
your code (`templateKey`, `subject`, and `html`, `text`, or `react`). `to` is required for both.

### `SendTemplateEmailOptions`

> **SendTemplateEmailOptions** = `SendEmailBase` & `TemplateEmailForm` & `Without`\<`CodeEmailFields` & `object`\>

### `SendCodeEmailOptions`

> **SendCodeEmailOptions** = `SendEmailBase` & `CodeEmailForm` & `Without`\<`TemplateEmailForm`\>

### `SendEmailBase`

What every send takes, whatever its form.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-distinctid-3"></a> `distinctId?` | `string` | The recipient's distinct ID in your product. The email's events go to this person. Without it, they go to a person whose distinct ID is the email address. |
| <a id="property-idempotencykey-2"></a> `idempotencyKey?` | `string` | 1 to 255 visible ASCII characters. A send with a key that PostHog has already accepted queues nothing and returns the first send's result. The same key with other options sends nothing and returns an error with code `idempotency_key_reused`. Without it, the client makes a UUID that covers its own retries. Pass a key derived from what the email is for, such as `welcome:user_123`, to cover retries outside this call too. PostHog keeps a key for 7 days after it queues the email, so finish every retry within 7 days. |
| <a id="property-maxretries-1"></a> `maxRetries?` | `number` | Overrides the client's `emailRequestMaxRetries` for this send. `0` turns retries off. |
| <a id="property-scheduledat-1"></a> `scheduledAt?` | `string` \| `Date` | When to send the email, at most 7 days ahead: a `Date`, or an ISO 8601 time with an offset, such as `2026-12-01T09:00:00Z` or `2026-12-01T10:00:00+01:00`. A time that has passed sends the email now. PostHog keeps the time to the millisecond, and the client rounds a finer time up to the next millisecond. Only PostHog Cloud schedules emails: on any other host, such as a self-hosted PostHog or a proxy, the client sends nothing and returns an error with code `scheduling_requires_cloud`. Work out a relative time, such as an hour from now, once, and send the same time when you send again with the same `idempotencyKey`. When the time has passed by PostHog's clock, PostHog sends the email now. The client accepts that as a send now when the time is at most 60 seconds after its first request to send the email, since the two clocks can drift. Uploading attachments comes before that request, and a retry doesn't move it. When PostHog accepts the email but doesn't confirm the time, such as when it sends now a later time, the client returns an error with code `schedule_not_confirmed` and the email's `messageId`. |
| <a id="property-to-3"></a> `to` | `string` | One recipient email address. |

### `TemplateEmailForm`

A template made transactional in PostHog, sent by its ID. Needs posthog-node 5.61.0 or later.
A template send takes no subject, body, sender, copies, or attachments: the template sets them.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-templatedata-1"></a> `templateData?` | `Record`\<`string`, `unknown`\> | Values for the template's `{{ variables.* }}` placeholders. Sent as `message_data`. |
| <a id="property-templateid"></a> `templateId` | `string` | The UUID of an email template made transactional in PostHog. |

### `CodeEmailForm`

> **CodeEmailForm** = `CodeEmailFields` & (\{ `html`: `string`; `react?`: `never`; `text?`: `string`; \} \| \{ `html?`: `string`; `react?`: `never`; `text`: `string`; \} \| \{ `html?`: `never`; `react`: `EmailReactElement`; `text?`: `string`; \})

Email content from your code, named by a key: `html`, `text` or both, or a `react` element
the client renders. PostHog sends it as is and never stores it. PostHog derives a missing
`text` from the `html`. Needs posthog-node 5.62.0 or later, and `react` needs 5.69.0 or later.

### `CodeEmailFields`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attachments"></a> `attachments?` | `EmailAttachment`[] | Files sent with the email: at most 10, and at most 40 MB for the whole email after Base64 encoding, about 29 MB of files. The SDK checks both before any request. It uploads each file PostHog doesn't have yet, then sends the email. When an upload fails, it sends nothing. Needs posthog-node 5.72.0 or later. |
| <a id="property-bcc"></a> `bcc?` | `string` \| `string`[] | Bare addresses that get a copy the other recipients never see. Needs posthog-node 5.72.0 or later. |
| <a id="property-captureengagement"></a> ~~`captureEngagement?`~~ | `boolean` | Whether PostHog captures the email's engagement events (sent, delivered, opened, clicked, bounced) as events of the recipient. Defaults to `true`. A project whose admin turned engagement capture off captures nothing, whatever the send asks. A template made in PostHog follows the project's setting. **Deprecated** Use `tracking: { engagement: false }`. It keeps working, but PostHog refuses a send that sets both `captureEngagement` and `tracking`. |
| <a id="property-category"></a> ~~`category?`~~ | `string` | **Deprecated** Code-sent emails are transactional only. A send that sets `category` is refused with `invalid_form` before any request, and no email is sent. Send marketing email through a PostHog workflow. |
| <a id="property-cc"></a> `cc?` | `string` \| `string`[] | Bare addresses, such as `'finance@example.com'`, that get a copy. Needs posthog-node 5.72.0 or later. |
| <a id="property-from"></a> `from?` | `string` | A verified sender, such as `'Acme <security@example.com>'`. Without it, the project's default sender. |
| <a id="property-headers"></a> `headers?` | `Record`\<`string`, `string`\> | Email headers that PostHog puts on the email itself, not on the request, such as `{ 'X-Entity-Ref-ID': 'order-1234' }`. The client leaves an empty object out and sends the rest as given. PostHog checks the names and values: - At most 8 headers. Allowed names are `In-Reply-To`, `References`, `List-Unsubscribe`, `List-Unsubscribe-Post`, `List-Id`, and any name that starts with `X-`, except `X-PostHog-` and `X-SES-`. - Each value is at most 870 ASCII characters, without line breaks. Only an `X-` header takes non-ASCII text, up to 200 UTF-8 bytes. - A header that PostHog sets itself keeps PostHog's value. PostHog refuses a header it doesn't take with code `invalid_header`, and the client refuses a value that isn't an object with the same code. A send with `templateId` doesn't take headers, and the PostHog test sender refuses them with `sandbox_fields_unsupported`. A PostHog that doesn't take headers yet refuses them with `field_not_accepted`. Needs posthog-node 6.4.0 or later. |
| <a id="property-replyto"></a> `replyTo?` | `string` \| `string`[] | One address or a list of addresses that replies go to. |
| <a id="property-sensitive"></a> `sensitive?` | `boolean` | Marks the email as sensitive, such as one that carries login links, reset tokens or codes. A sensitive email keeps its links as they are unless `tracking` turns clicks on, leaves its subject off engagement events, and keeps its content out of PostHog's logs. Without it, a send whose `templateKey` matches a template saved in PostHog follows that template's setting, and any other send is sensitive. PostHog refuses `sensitive: false` when the matching template is sensitive. Needs posthog-node 5.71.0 or later. |
| <a id="property-subject"></a> `subject` | `string` | The subject line. |
| <a id="property-tags"></a> `tags?` | `Record`\<`string`, `string`\> | Tags that PostHog adds to the email's events, such as `{ plan: 'pro' }`. They come back as `$email_tags` on the sent, delivered, opened, clicked and bounced events, so you can break them down by `properties.$email_tags.plan`. The client leaves an empty object out and sends the rest as given. PostHog checks the names and values: - At most 10 tags. - A name is 1 to 64 letters, digits, `_` and `-`, and starts with a letter or digit. - A value is 1 to 256 of the same characters. PostHog refuses a tag it doesn't take with code `invalid_tag`, and the client refuses a value that isn't an object with the same code. A send with `templateId` doesn't take tags, and the PostHog test sender refuses them with `sandbox_fields_unsupported`. A PostHog that doesn't take tags yet refuses them with `field_not_accepted`. Needs posthog-node 6.4.0 or later. |
| <a id="property-templatekey"></a> `templateKey` | `string` | Names the email, such as `'password-reset'`, so its metrics, logs and status group under it in PostHog. Letters, digits, hyphens and underscores, at most 400. |
| <a id="property-tracking"></a> `tracking?` | `boolean` \| `EmailTracking` | What PostHog tracks for this email. Without it, PostHog counts opens with its open pixel, captures engagement events, and counts clicks only when the email isn't sensitive. - `true` turns on opens, clicks and engagement events. - `false` turns off all tracking, including kinds PostHog adds later. PostHog can't count the email's opens or clicks, and captures no engagement events. - An object turns each kind on or off. A key you leave out keeps its default. Turn clicks on for a sensitive email only when its links are safe to send through PostHog's click tracking. Needs posthog-node 5.71.0 or later. |

### `EmailAttachment`

A file sent with the email.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-content"></a> `content` | `string` \| `Uint8Array`\<`ArrayBufferLike`\> | The file's bytes, or its content already Base64 encoded. At least one byte. |
| <a id="property-contentid"></a> `contentId?` | `string` | Shows the file inline where the HTML has `<img src="cid:...">` with this id. |
| <a id="property-contenttype"></a> `contentType?` | `string` | A MIME type, such as `'application/pdf'`. |
| <a id="property-filename"></a> `filename` | `string` | The name the recipient sees, such as `'invoice.pdf'`. |
| <a id="property-path"></a> `path?` | `undefined` | PostHog can't fetch a file from a path or URL: read the file and pass its `content`. |

### `EmailTracking`

Which kinds of tracking a send with `templateKey` turns on.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-clicks"></a> `clicks?` | `boolean` | Counts clicks by sending the email's links through PostHog's click tracking. Defaults to `false` for a sensitive email and `true` for any other. Needs `opens`: PostHog refuses a send with `opens: false` and `clicks: true`. |
| <a id="property-engagement"></a> `engagement?` | `boolean` | Captures the email's engagement events (sent, delivered, opened, clicked, bounced) as events of the recipient. Defaults to `true`. A project whose admin turned engagement capture off captures nothing, whatever the send asks. |
| <a id="property-opens"></a> `opens?` | `boolean` | Counts opens with PostHog's open pixel. Defaults to `true`. |

### `EmailReactElement`

A React element, such as `<WelcomeEmail firstName="Ada" />`. Typed by its shape, so
posthog-node needs no React types.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-props"></a> `props` | `unknown` |
| <a id="property-type"></a> `type` | `unknown` |

### `SendEmailResponse`

> **SendEmailResponse** = \{ `data`: `SendEmailResult`; `error`: `null`; \} \| \{ `data`: `null`; `error`: `EmailError`; \}

What `posthog.emails.send()` resolves to. Exactly one of `data` and `error` is set.
The promise does not reject.

### `SendEmailResult`

The queued email. A result means PostHog queued the email, not that it was delivered.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-id-1"></a> `id` | `string` | The queued email's message ID. |
| <a id="property-replayed"></a> `replayed` | `boolean` | True when PostHog had already accepted this idempotency key and returned the first send's result. |
| <a id="property-scheduledat-2"></a> `scheduledAt?` | `string` \| `null` | Only for a send with `scheduledAt`: the time the email waits for, as an ISO 8601 UTC timestamp, or `null` when the time had passed and the email goes out now. |
| <a id="property-warnings-1"></a> `warnings` | `EmailWarning`[] | - |

### `EmailWarning`

A warning PostHog returned with a queued email.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-code"></a> `code` | `string` |
| <a id="property-fix"></a> `fix?` | `string` |
| <a id="property-message"></a> `message` | `string` |

### `GetEmailResponse`

> **GetEmailResponse** = \{ `data`: `EmailStatus`; `error`: `null`; \} \| \{ `data`: `null`; `error`: `EmailError`; \}

What `posthog.emails.get()` resolves to. Exactly one of `data` and `error` is set.
The promise does not reject.

### `EmailStatus`

The status of an email that `posthog.emails.send()` queued.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-createdat"></a> `createdAt` | `string` | When PostHog queued the email, as an ISO 8601 timestamp. |
| <a id="property-id"></a> `id` | `string` | The message ID that `send()` returned. |
| <a id="property-reason"></a> `reason` | `string` \| `null` | Why a failed email was not sent, such as `provider_error` or `recipient_suppressed`, or the bounce type of a bounced email: `hard`, `soft` or `unknown`. Null otherwise. |
| <a id="property-status"></a> `status` | `EmailDeliveryStatus` \| `string` & `object` | Where the email is now, such as `delivered`. See `EmailDeliveryStatus`. |
| <a id="property-statusat"></a> `statusAt` | `string` | When the email reached its current status, as an ISO 8601 timestamp. |

### `EmailDeliveryStatus`

> **EmailDeliveryStatus** = `"scheduled"` \| `"queued"` \| `"sent"` \| `"failed"` \| `"delivered"` \| `"bounced"` \| `"complained"`

What happened to an email. Later SDK versions can see values this list does not have yet.

- `scheduled`: the email waits for the time `send()` scheduled it for.
- `queued`: the email waits to go out.
- `sent`: PostHog handed the email to the email provider.
- `failed`: the email was not sent, and `reason` says why.
- `delivered`: the recipient's mail server accepted the email.
- `bounced` and `complained`: the recipient's mail provider reported them after delivery.

### `SetEmailPreferencesOptions`

Options for `posthog.emails.setPreferences()`. Set `allMarketing`, `topics`, or both.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-allmarketing-1"></a> `allMarketing?` | `boolean` | `false` opts the recipient out of every marketing topic. `true` lifts that opt-out. Applied before `topics`. |
| <a id="property-to-4"></a> `to` | `string` | The recipient's email address, exactly as Workflows sends to it. Matching is exact, so `Jane@example.com` and `jane@example.com` are two recipients. |
| <a id="property-topics-1"></a> `topics?` | `Record`\<`string`, `boolean`\> | Topic key to `false` to opt the recipient out of that topic, or `true` to opt them back in. Topic keys are the ones you set under Workflows opt-outs. Opting back in to one marketing topic after an all-marketing opt-out lifts that opt-out, so `allMarketing` becomes `true`, and keeps the other marketing topics opted out. Topics you leave out keep their current choice. |

### `SetEmailPreferencesResponse`

> **SetEmailPreferencesResponse** = \{ `data`: `EmailPreferences`; `error`: `null`; \} \| \{ `data`: `null`; `error`: `EmailError`; \}

What `posthog.emails.setPreferences()` resolves to. Exactly one of `data` and `error` is set.
The promise does not reject.

### `EmailPreferences`

A recipient's preferences after the change.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-allmarketing"></a> `allMarketing` | `boolean` \| `null` | `false` when the recipient opted out of all marketing, `true` when they opted back in, `null` when they never chose. |
| <a id="property-to-2"></a> `to` | `string` | - |
| <a id="property-topics"></a> `topics` | `Record`\<`string`, `boolean`\> | Topic key to `false` (opted out) or `true` (opted in), for every topic the recipient chose. |

## Flush

### `PostHog.flush`

> **flush**(): `Promise`\<`void`\>

Sends all queued events and spans, and resolves when every send has finished.
It does not reject when delivery fails: those failures arrive on the `'error'` event.

It has no overall timeout. In an AWS Lambda handler, race it against the time the invocation
has left, and keep 100 ms to return. The race limits the wait. It does not cancel the flush.

#### Returns

`Promise`\<`void`\>

#### Example

```ts
const remainingMs = Math.max(0, context.getRemainingTimeInMillis() - 100)
let timer: ReturnType<typeof setTimeout> | undefined
try {
  await Promise.race([
    client.flush(),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('PostHog flush timed out')), remainingMs)
    }),
  ])
} catch (err) {
  console.error('PostHog flush failed', err)
} finally {
  clearTimeout(timer)
}
```

## Get feature flag

### `PostHog.getFeatureFlag`

> **getFeatureFlag**(`key`, `distinctId`, `options?`): `Promise`\<`FeatureFlagValue` \| `undefined`\>

Get the value of a feature flag for a specific user.

A boolean `false` is a conclusive off evaluation. `undefined` means no result is available,
for example because the key was not returned or local-only evaluation was inconclusive.
Local evaluation resolves cached inactive definitions to `false`; remote evaluation omits
globally inactive flags, so the result depends on which evaluation path is available.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | \{ `disableGeoip?`: `boolean`; `groupProperties?`: `Record`\<`string`, `Properties`\>; `groupPropertyKeysKnownAbsent?`: `Record`\<`string`, `string`[]\>; `groups?`: `Record`\<`string`, `string`\>; `onlyEvaluateLocally?`: `boolean`; `personProperties?`: `Properties`; `personPropertyKeysKnownAbsent?`: `string`[]; `sendFeatureFlagEvents?`: `boolean`; \} | Optional configuration for flag evaluation |
| `options.disableGeoip?` | `boolean` | - |
| `options.groupProperties?` | `Record`\<`string`, `Properties`\> | - |
| `options.groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | - |
| `options.groups?` | `Record`\<`string`, `string`\> | - |
| `options.onlyEvaluateLocally?` | `boolean` | - |
| `options.personProperties?` | `Properties` | - |
| `options.personPropertyKeysKnownAbsent?` | `string`[] | - |
| `options.sendFeatureFlagEvents?` | `boolean` | - |

#### Returns

`Promise`\<`FeatureFlagValue` \| `undefined`\>

Promise that resolves to the flag value, or undefined when no evaluation is available

#### Examples

```ts
// Basic feature flag check
const flagValue = await client.getFeatureFlag('new-feature', 'user_123')
if (flagValue === 'variant-a') {
  // Show variant A
} else if (flagValue === 'variant-b') {
  // Show variant B
} else {
  // Flag evaluated off, or no value was returned
}
```

```ts
// With groups and properties
const flagValue = await client.getFeatureFlag('org-feature', 'user_123', {
  groups: { organization: 'acme-corp' },
  personProperties: { plan: 'enterprise' },
  groupProperties: { organization: { tier: 'premium' } }
})
```

```ts
// Only evaluate locally
const flagValue = await client.getFeatureFlag('local-flag', 'user_123', {
  onlyEvaluateLocally: true
})
```

#### Deprecated

Use evaluateFlags and call `flags.getFlag(key)` on the returned snapshot.
  This consolidates flag evaluation into a single `/flags` request per incoming request and
  avoids drift between the values your code branched on and the values attached to events.
  Will be removed in the next major version.

## Get feature flag payload

### `PostHog.getFeatureFlagPayload`

> **getFeatureFlagPayload**(`key`, `distinctId`, `matchValue?`, `options?`): `Promise`\<`JsonType` \| `undefined`\>

Get the payload for a feature flag.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `distinctId` | `string` | The user's distinct ID |
| `matchValue?` | `FeatureFlagValue` | Optional match value to get payload for |
| `options?` | \{ `disableGeoip?`: `boolean`; `groupProperties?`: `Record`\<`string`, `Properties`\>; `groupPropertyKeysKnownAbsent?`: `Record`\<`string`, `string`[]\>; `groups?`: `Record`\<`string`, `string`\>; `onlyEvaluateLocally?`: `boolean`; `personProperties?`: `Properties`; `personPropertyKeysKnownAbsent?`: `string`[]; `sendFeatureFlagEvents?`: `boolean`; \} | Optional configuration for flag evaluation |
| `options.disableGeoip?` | `boolean` | - |
| `options.groupProperties?` | `Record`\<`string`, `Properties`\> | - |
| `options.groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | - |
| `options.groups?` | `Record`\<`string`, `string`\> | - |
| `options.onlyEvaluateLocally?` | `boolean` | - |
| `options.personProperties?` | `Properties` | - |
| `options.personPropertyKeysKnownAbsent?` | `string`[] | - |
| `options.sendFeatureFlagEvents?` | `boolean` | **Deprecated** THIS OPTION HAS NO EFFECT, kept here for backwards compatibility reasons. |

#### Returns

`Promise`\<`JsonType` \| `undefined`\>

Promise that resolves to the flag payload or undefined

#### Examples

```ts
// Get payload for a feature flag
const payload = await client.getFeatureFlagPayload('flag-key', 'user_123')
if (payload) {
  console.log('Flag payload:', payload)
}
```

```ts
// Get payload with specific match value
const payload = await client.getFeatureFlagPayload('flag-key', 'user_123', 'variant-a')
```

```ts
// With groups and properties
const payload = await client.getFeatureFlagPayload('org-flag', 'user_123', undefined, {
  groups: { organization: 'acme-corp' },
  personProperties: { plan: 'enterprise' }
})
```

#### Deprecated

Use evaluateFlags and call `flags.getFlagPayload(key)` on the returned
  snapshot. This consolidates flag evaluation into a single `/flags` request per incoming
  request. Will be removed in the next major version.

## Get feature flag result

### `PostHog.getFeatureFlagResult`

> **getFeatureFlagResult**(`key`, `options?`): `Promise`\<`FeatureFlagResult` \| `undefined`\>

Get the result of evaluating a feature flag, including its value and payload.
This is more efficient than calling getFeatureFlag and getFeatureFlagPayload separately when you need both.
A result with `enabled: false` is a conclusive off evaluation; `undefined` means no evaluation
is available. Local evaluation resolves cached inactive definitions to `enabled: false`, while
remote evaluation omits globally inactive flags.

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `options?` | `FlagEvaluationOptions` | Optional configuration for flag evaluation |

##### Returns

`Promise`\<`FeatureFlagResult` \| `undefined`\>

Promise that resolves to the flag result or undefined

##### Examples

```ts
// Get flag result
const result = await client.getFeatureFlagResult('my-flag', 'user_123')
if (result) {
  console.log('Flag enabled:', result.enabled)
  console.log('Variant:', result.variant)
  console.log('Payload:', result.payload)
}
```

```ts
// With groups and properties
const result = await client.getFeatureFlagResult('org-feature', 'user_123', {
  groups: { organization: 'acme-corp' },
  personProperties: { plan: 'enterprise' }
})
```

#### Call Signature

> **getFeatureFlagResult**(`key`, `distinctId`, `options?`): `Promise`\<`FeatureFlagResult` \| `undefined`\>

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `FlagEvaluationOptions` | Optional configuration for flag evaluation |

##### Returns

`Promise`\<`FeatureFlagResult` \| `undefined`\>

Promise that resolves to the flag result or undefined

##### Description

Get the result of evaluating a feature flag, including its value and payload.
This is more efficient than calling getFeatureFlag and getFeatureFlagPayload separately when you need both.

##### Example

```ts
const result = await client.getFeatureFlagResult('my-flag', 'user_123')
if (result) {
  console.log('Flag enabled:', result.enabled)
  console.log('Variant:', result.variant)
  console.log('Payload:', result.payload)
}
```

## Get feature flags

### `PostHog.getAllFlags`

> **getAllFlags**(`options?`): `Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

Get all feature flag values for a specific user.

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation |

##### Returns

`Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

Promise that resolves to a record of flag keys and their values

##### Examples

```ts
// Get all flags for a user
const allFlags = await client.getAllFlags('user_123')
console.log('User flags:', allFlags)
// Output: { 'flag-1': 'variant-a', 'flag-2': false, 'flag-3': 'variant-b' }
```

```ts
// With specific flag keys
const specificFlags = await client.getAllFlags('user_123', {
  flagKeys: ['flag-1', 'flag-2']
})
```

```ts
// With groups and properties
const orgFlags = await client.getAllFlags('user_123', {
  groups: { organization: 'acme-corp' },
  personProperties: { plan: 'enterprise' }
})
```

#### Call Signature

> **getAllFlags**(`distinctId`, `options?`): `Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation |

##### Returns

`Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

Promise that resolves to a record of flag keys and their values

##### Description

Get all feature flag values for a specific user.

## Get feature flags and payloads

### `PostHog.getAllFlagsAndPayloads`

> **getAllFlagsAndPayloads**(`options?`): `Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

Get all feature flag values and payloads for a specific user.

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation |

##### Returns

`Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

Promise that resolves to flags and payloads

##### Examples

```ts
// Get all flags and payloads for a user
const result = await client.getAllFlagsAndPayloads('user_123')
console.log('Flags:', result.featureFlags)
console.log('Payloads:', result.featureFlagPayloads)
```

```ts
// With specific flag keys
const result = await client.getAllFlagsAndPayloads('user_123', {
  flagKeys: ['flag-1', 'flag-2']
})
```

```ts
// Only evaluate locally
const result = await client.getAllFlagsAndPayloads('user_123', {
  onlyEvaluateLocally: true
})
```

#### Call Signature

> **getAllFlagsAndPayloads**(`distinctId`, `options?`): `Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation |

##### Returns

`Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

Promise that resolves to flags and payloads

##### Description

Get all feature flag values and payloads for a specific user.

## Evaluate flags

### `PostHog.evaluateFlags`

> **evaluateFlags**(`options?`): `Promise`\<`FeatureFlagEvaluations`\>

Evaluate all feature flags for a user in a single call and return a
FeatureFlagEvaluations snapshot. Branch on `.isEnabled()` / `.getFlag()`,
then pass the same snapshot to `capture()` via the `flags` option so the
captured event carries the exact flag values the code branched on.

Prefer this over repeated `isFeatureEnabled()` / `getFeatureFlag()` calls and
over `capture({ sendFeatureFlags: true })` — it consolidates flag evaluation
into a single `/flags` request per incoming request.

**Local evaluation is transparent.** When the poller can resolve a flag from
cached definitions, no network call is made and the snapshot's `$feature_flag_called`
events are tagged `locally_evaluated: true`. A requested key missing from local
definitions is included in a `/flags` fallback unless `onlyEvaluateLocally` is true.
Locally resolved values remain authoritative when remote results are merged. In particular,
a cached inactive definition is a conclusive `false` result locally, while remote evaluation
omits globally inactive flags and therefore leaves those keys absent.

**Exposure events.** `isEnabled()` and `getFlag()` send a `$feature_flag_called` event the
first time each flag value is read for a user. Experiments use these events as exposures.
When a config version 2 flag assigns an experiment variant, locally or remotely, the read also
sends `$experiment_exposure`, once per user, groups, flag, rule and variant.
The client's `sendFeatureFlagEvent` option sets the default for these reads. Pass
`{ sendFeatureFlagEvents: true }` or `{ sendFeatureFlagEvents: false }` to a read to override
it, so one snapshot can serve both experiment flags and flags that should send no events.
The option governs both events. `getFlagPayload()` never sends events.

**Trim the request.** Pass `flagKeys` to scope local evaluation, the underlying
`/flags` request, and the returned snapshot to a subset of flags. Remote evaluation
responses are not cached, so a key missing both locally and remotely costs one
`/flags` request per `evaluateFlags()` call.

**Trim the event payload.** Use `flags.only([...])` or `flags.onlyAccessed()`
to filter which flags get attached to a captured event without re-fetching.

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation. Supports the same fields as `getAllFlags()`. `flagKeys` scopes local evaluation, the `/flags` request, and the returned snapshot. `onlyEvaluateLocally` prevents fallback and leaves unresolved keys absent; the snapshot's `unresolvedFlags` lists them with a reason. |

##### Returns

`Promise`\<`FeatureFlagEvaluations`\>

Promise that resolves to a `FeatureFlagEvaluations` snapshot

##### Examples

Basic usage:
```ts
const flags = await client.evaluateFlags('user_123', {
  personProperties: { plan: 'enterprise' },
})
if (flags.isEnabled('new-dashboard')) {
  renderNewDashboard()
}
client.capture({ distinctId: 'user_123', event: 'page_viewed', flags })
```

Scope the `/flags` request to specific keys:
```ts
const flags = await client.evaluateFlags('user_123', {
  flagKeys: ['new-dashboard', 'checkout-flow'],
  personProperties: { plan: 'enterprise' },
})
```

Attach only the flags the developer actually checked:
```ts
const flags = await client.evaluateFlags('user_123')
if (flags.isEnabled('new-dashboard')) { ... }
client.capture({ distinctId: 'user_123', event: 'page_viewed', flags: flags.onlyAccessed() })
```

Use `withContext()` to avoid repeating the distinctId:
```ts
await client.withContext({ distinctId: 'user_123' }, async () => {
  const flags = await client.evaluateFlags()
  if (flags.isEnabled('new-dashboard')) { ... }
  client.capture({ event: 'page_viewed', flags })
})
```

#### Call Signature

> **evaluateFlags**(`distinctId`, `options?`): `Promise`\<`FeatureFlagEvaluations`\>

##### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation. `flagKeys` scopes local evaluation, the `/flags` request, and the returned snapshot. Missing local keys trigger fallback unless `onlyEvaluateLocally` is true. |

##### Returns

`Promise`\<`FeatureFlagEvaluations`\>

##### Description

Evaluate all feature flags for a specific user.

### `FeatureFlagEvaluations`

A snapshot of feature flag evaluations for a single distinctId at a point in time.

Returned by IPostHog.evaluateFlags — branch on `isEnabled()` / `getFlag()`
and pass the same object to `capture()` via the `flags` option so the captured event
carries the exact flag values the code branched on.

```ts
const flags = await posthog.evaluateFlags(distinctId, { personProperties: { plan: 'enterprise' } })

if (flags.isEnabled('new-dashboard')) {
  renderNewDashboard()
}

posthog.capture({ distinctId, event: 'page_viewed', flags })
```

To narrow the set of flags that get attached to a captured event, use the in-memory
helpers `only([...])` and `onlyAccessed()`. To narrow the set of flags requested from
the server in the first place, pass `flagKeys` to `evaluateFlags()`.

#### Accessors

##### keys

###### Get Signature

> **get** **keys**(): `string`[]

Returns the flag keys that are part of this evaluation.

###### Returns

`string`[]

##### unresolvedFlags

###### Get Signature

> **get** **unresolvedFlags**(): `Readonly`\<`Record`\<`string`, `UnresolvedFlagReason`\>\>

Flags that have a loaded local definition but that neither local evaluation nor a remote
fallback resolved, mapped to the reason local evaluation was inconclusive. These flags are
absent from `keys`, and their accessors return undefined (`isEnabled` returns false). Reading
this does not count as an access and does not fire any event.

Always empty on snapshots returned by `only()` / `onlyAccessed()`.

###### Returns

`Readonly`\<`Record`\<`string`, `UnresolvedFlagReason`\>\>

#### Methods

##### getFlag()

> **getFlag**(`key`, `options?`): `FeatureFlagValue` \| `undefined`

Get the evaluated value of a feature flag. Fires a `$feature_flag_called` event
on the first access per (distinctId, flag, value) tuple, unless events are off for
this read (see `options.sendFeatureFlagEvents`).

Returns the variant string for multivariate flags, `true` for boolean flags that
evaluate on, `false` for boolean flags that conclusively evaluate off, and `undefined`
for flags that were not returned by the evaluation. Cached inactive definitions are
conclusive `false` results during local evaluation, while remote evaluation omits
globally inactive flags.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `options?` | \{ `sendFeatureFlagEvents?`: `boolean`; \} | `sendFeatureFlagEvents`: whether this read sends a `$feature_flag_called` event. Defaults to the client's `sendFeatureFlagEvent` option, which defaults to `true`. When `false`, the read sends nothing and does not mark the flag as reported, so a later read that sends events still reports it. The flag still counts as accessed for `onlyAccessed()`. |
| `options.sendFeatureFlagEvents?` | `boolean` | - |

###### Returns

`FeatureFlagValue` \| `undefined`

##### getFlagPayload()

> **getFlagPayload**(`key`): `JsonType` \| `undefined`

Get the payload associated with a feature flag. Does not count as an access
for `onlyAccessed()` and does not fire any event.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

###### Returns

`JsonType` \| `undefined`

##### isEnabled()

> **isEnabled**(`key`, `options?`): `boolean`

Check whether a feature flag is enabled. Fires a `$feature_flag_called` event
on the first access per (distinctId, flag, value) tuple, deduped via the SDK's
existing cache, unless events are off for this read (see `options.sendFeatureFlagEvents`).

Flags that were not returned from the underlying evaluation resolve to
`options.defaultValue` (`false` unless overridden). A flag that has a value —
including a conclusive `false` result and variant strings — always wins over
`options.defaultValue`. Use `getFlag()` to distinguish an absent result from `false`.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `options?` | \{ `defaultValue?`: `boolean`; `sendFeatureFlagEvents?`: `boolean`; \} | `defaultValue`: the result when the flag is not in the snapshot. `sendFeatureFlagEvents`: whether this read sends a `$feature_flag_called` event. Defaults to the client's `sendFeatureFlagEvent` option, which defaults to `true`. When `false`, the read sends nothing and does not mark the flag as reported, so a later read that sends events still reports it. The flag still counts as accessed for `onlyAccessed()`. |
| `options.defaultValue?` | `boolean` | - |
| `options.sendFeatureFlagEvents?` | `boolean` | - |

###### Returns

`boolean`

##### only()

> **only**(`keys`): `FeatureFlagEvaluations`

Return a filtered copy containing only flags with the given keys. Keys that
are not present in the evaluation are dropped and logged as a warning.

**Note:** like `onlyAccessed()`, the returned snapshot is intended for `capture()`.
Branching on a filtered key that was excluded from the slice is a no-op.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `keys` | `string`[] |

###### Returns

`FeatureFlagEvaluations`

##### onlyAccessed()

> **onlyAccessed**(): `FeatureFlagEvaluations`

Return a filtered copy containing only flags that have been accessed via
`isEnabled()` or `getFlag()` before this call, including reads that sent no
`$feature_flag_called` event.

Order-dependent: if nothing has been accessed yet, the returned snapshot is
empty. The method honors its name — pre-access if you want a populated result.

**Note:** the returned snapshot is intended for `capture()`, not for further
branching. Calling `isEnabled()` / `getFlag()` on it for a key that was filtered
out is a no-op (no event is fired) — the flag wasn't actually missing, it was
excluded from the slice.

###### Returns

`FeatureFlagEvaluations`

## Group identify

### `PostHog.groupIdentify`

> **groupIdentify**(`data`): `void`

Queue a `$groupidentify` event to create or update a group and its properties (requires Group Analytics).

Projects support up to 5 group types. Set `name` in `properties` for the group's display name in PostHog, otherwise PostHog shows `groupKey`. When `distinctId` is omitted outside `withContext()`, it falls back to `$<groupType>_<groupKey>`. Group identify events don't inherit context `sessionId`. Pass `groups` on `capture()` and `evaluateFlags()` to link events and flags to the group.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `GroupIdentifyMessage` | Group identify payload |

#### Returns

`void`

#### Examples

```ts
// Create or update a company group
client.groupIdentify({
  groupType: 'company',
  groupKey: 'acme-corp',
  properties: {
    name: 'Acme Corporation',
    industry: 'Technology',
    employee_count: 500,
  },
  distinctId: 'user_123',
})
```

```ts
// Update organization properties using fallback distinctId ($organization_org-456)
client.groupIdentify({
  groupType: 'organization',
  groupKey: 'org-456',
  properties: {
    plan: 'enterprise',
    region: 'US-West',
  },
})
```

### `PostHog.groupIdentifyImmediate`

> **groupIdentifyImmediate**(`data`): `Promise`\<`void`\>

Send a `$groupidentify` event immediately and wait for the HTTP send attempt to settle.

Follows the same `name` property, `distinctId` fallback (`$<groupType>_<groupKey>`), and `groups` linking rules as `groupIdentify()`. Use in short-lived runtimes where the process can freeze before a background flush.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `GroupIdentifyMessage` | Group identify payload |

#### Returns

`Promise`\<`void`\>

Promise that resolves when the group identify call settles

#### Example

```ts
// Immediately create or update a company group
await client.groupIdentifyImmediate({
  groupType: 'company',
  groupKey: 'acme-corp',
  properties: {
    name: 'Acme Corporation',
    industry: 'Technology',
    employee_count: 500,
  },
})
```

## Is feature enabled

### `PostHog.isFeatureEnabled`

> **isFeatureEnabled**(`key`, `distinctId`, `options?`): `Promise`\<`boolean` \| `undefined`\>

Check if a feature flag is enabled for a specific user.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | \{ `disableGeoip?`: `boolean`; `groupProperties?`: `Record`\<`string`, `Properties`\>; `groupPropertyKeysKnownAbsent?`: `Record`\<`string`, `string`[]\>; `groups?`: `Record`\<`string`, `string`\>; `onlyEvaluateLocally?`: `boolean`; `personProperties?`: `Properties`; `personPropertyKeysKnownAbsent?`: `string`[]; `sendFeatureFlagEvents?`: `boolean`; \} | Optional configuration for flag evaluation |
| `options.disableGeoip?` | `boolean` | - |
| `options.groupProperties?` | `Record`\<`string`, `Properties`\> | - |
| `options.groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | - |
| `options.groups?` | `Record`\<`string`, `string`\> | - |
| `options.onlyEvaluateLocally?` | `boolean` | - |
| `options.personProperties?` | `Properties` | - |
| `options.personPropertyKeysKnownAbsent?` | `string`[] | - |
| `options.sendFeatureFlagEvents?` | `boolean` | - |

#### Returns

`Promise`\<`boolean` \| `undefined`\>

Promise that resolves to true if the flag evaluates on, false if it conclusively evaluates off, or undefined when no evaluation is available

#### Examples

```ts
// Basic feature flag check
const isEnabled = await client.isFeatureEnabled('new-feature', 'user_123')
if (isEnabled) {
  // Feature is enabled
  console.log('New feature is active')
} else {
  // Flag evaluated off, or no value was returned
  console.log('New feature is not active')
}
```

```ts
// With groups and properties
const isEnabled = await client.isFeatureEnabled('org-feature', 'user_123', {
  groups: { organization: 'acme-corp' },
  personProperties: { plan: 'enterprise' }
})
```

#### Deprecated

Use evaluateFlags and call `flags.isEnabled(key)` on the returned snapshot.
  This consolidates flag evaluation into a single `/flags` request per incoming request.
  Will be removed in the next major version.

## Is opt out

### `PostHog.isDisabled`

> **get** **isDisabled**(): `boolean`

Checks whether the client is disabled from capturing events.

##### Example

```ts
if (!client.isDisabled) {
  client.capture({ distinctId: 'user_123', event: 'page_viewed' })
}
```

##### Returns

`boolean`

`true` when capture and network requests are disabled

### `PostHog.optedOut`

> **get** **optedOut**(): `boolean`

Checks whether the client is currently opted out.

##### Example

```ts
if (client.optedOut) {
  console.log('Capture is paused for this client')
}
```

##### Returns

`boolean`

`true` when the client is opted out

## Opt in

### `PostHog.disable`

> **disable**(): `Promise`\<`void`\>

Disable the PostHog client (opt-out).

#### Returns

`Promise`\<`void`\>

Promise that resolves when the client is disabled

#### Example

```ts
// Disable client
await client.disable()
// Client is now disabled and will not capture events
```

### `PostHog.enable`

> **enable**(): `Promise`\<`void`\>

Enable the PostHog client (opt-in).

#### Returns

`Promise`\<`void`\>

Promise that resolves when the client is enabled

#### Example

```ts
// Enable client
await client.enable()
// Client is now enabled and will capture events
```

### `PostHog.optIn`

> **optIn**(): `Promise`\<`void`\>

Opts the client in so it resumes capturing events.

Equivalent to `enable()`.

#### Returns

`Promise`\<`void`\>

Promise that resolves when the client opts back in

#### Example

```ts
await client.optIn()
```

### `PostHog.optOut`

> **optOut**(): `Promise`\<`void`\>

Opts the client out so it stops capturing events.

Equivalent to `disable()`.

#### Returns

`Promise`\<`void`\>

Promise that resolves when the client opts out

#### Example

```ts
await client.optOut()
```

## Register

### `PostHog.register`

> **register**(`properties`): `Promise`\<`void`\>

Register properties that every event sent by this client carries.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `properties` | `PostHogEventProperties` | The properties to add to every event |

#### Returns

`Promise`\<`void`\>

#### Remarks

Each event fills the keys it left unset in this order: the event's own values, then context
properties, then these, then the values the SDK adds (such as `$is_server` and
`$geoip_disable`). `beforeSend` sees the result and can change it.

A `$process_person_profile` registered here never reaches `$identify`, `$create_alias`,
`$merge_dangerously`, `$groupidentify`, `$set` or `$set_once` events (see `registerOptions()`).

#### Example

```ts
await client.register({ service: 'billing' })
```

## Reload feature flags

### `PostHog.reloadFeatureFlags`

> **reloadFeatureFlags**(): `Promise`\<`void`\>

Reload feature flag definitions from the configured cache provider or PostHog for local evaluation.

#### Returns

`Promise`\<`void`\>

Promise that resolves when flags are reloaded

#### Examples

```ts
// Force reload of feature flags
await client.reloadFeatureFlags()
console.log('Feature flags reloaded')
```

```ts
// Reload before evaluating flags
await client.reloadFeatureFlags()
const flags = await client.evaluateFlags('user_123')
const value = flags.getFlag('flag-key')
```

## Set person properties

### `PostHog.setPersonProperties`

> **setPersonProperties**(`data`): `void`

Queue a `$set` event to set or set-once properties on a person profile.

Falls back to `withContext()` when `distinctId` is blank, and no-ops when both `properties` and `propertiesOnce` are empty.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `SetPersonPropertiesMessage` | Distinct ID and person properties to set |

#### Returns

`void`

#### Example

```ts
client.setPersonProperties({
  distinctId: 'user_123',
  properties: { plan: 'premium' },
  propertiesOnce: { first_seen: '2026-06-15' },
})
```

### `PostHog.unsetPersonProperties`

> **unsetPersonProperties**(`data`): `void`

Queue a `$set` event carrying `$unset` to remove properties from a person profile.

Falls back to `withContext()` when `distinctId` is blank, and no-ops when `properties` is empty.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `UnsetPersonPropertiesMessage` | Distinct ID and property names to unset |

#### Returns

`void`

#### Example

```ts
client.unsetPersonProperties({
  distinctId: 'user_123',
  properties: ['plan', 'email'],
})
```

## Shutdown

### `PostHog.shutdown`

> **shutdown**(`shutdownTimeoutMs?`): `Promise`\<`void`\>

Shuts down the client, drains pending queues, and flushes queued telemetry before exit.

Call `shutdown()` once on process exit. Use `flush()` when you'll keep reusing the client.

- **What it stops and drains.** Halts flag polling, calls `flagDefinitionCacheProvider.shutdown()`, and drains analytics events, AI events, logs, metrics, and ended spans.
- **Shared timeout budget.** Analytics queues and OTel signal flushing share `shutdownTimeoutMs`. Open spans that haven't ended are discarded.
- **Delivery vs. ingestion.** Resolving confirms the client tried to drain within `shutdownTimeoutMs`, not that PostHog ingested every event.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `shutdownTimeoutMs?` | `number` | `30000` | Maximum wait in milliseconds, defaulting to `30000` |

#### Returns

`Promise`\<`void`\>

Promise that resolves when shutdown finishes or hits `shutdownTimeoutMs`

#### Examples

```ts
await client.shutdown()
```

```ts
// Shutdown with a 5-second timeout
await client.shutdown(5000)
```

## Unregister

### `PostHog.unregister`

> **unregister**(`property`): `Promise`\<`void`\>

Remove a property added with `register()` or the `superProperties` option.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `property` | `string` | The property name to remove |

#### Returns

`Promise`\<`void`\>

## Flag definition loader

### `PostHog.isLocalEvaluationReady`

> **isLocalEvaluationReady**(): `boolean`

Check if local evaluation of feature flags is ready.

#### Returns

`boolean`

`true` if flag definitions have loaded and include at least one flag, `false` otherwise

#### Example

```ts
// Check if ready before evaluating
if (client.isLocalEvaluationReady()) {
  const flags = await client.evaluateFlags('user_123', { onlyEvaluateLocally: true })
  const value = flags.getFlag('flag-key')
} else {
  const flags = await client.evaluateFlags('user_123')
  const value = flags.getFlag('flag-key')
}
```

#### Remarks

Readiness requires at least one loaded flag definition. A successful load that returns no flags (for example, after every flag is deleted) doesn't count as ready, and readiness returns to `false` if a later load returns no flags. To react to every successful load, including empty ones, listen for the `localEvaluationFlagsLoaded` event, which reports the number of loaded flags.

### `PostHog.waitForLocalEvaluationReady`

> **waitForLocalEvaluationReady**(`timeoutMs?`): `Promise`\<`boolean`\>

Wait for local evaluation of feature flags to be ready.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `timeoutMs?` | `number` | `30000` | Timeout in milliseconds |

#### Returns

`Promise`\<`boolean`\>

Promise that resolves to true if ready, false if timed out or if the next load returned no flags

#### Examples

```ts
// Wait for local evaluation
const isReady = await client.waitForLocalEvaluationReady()
if (isReady) {
  console.log('Local evaluation is ready')
} else {
  console.log('Local evaluation timed out')
}
```

```ts
// Wait with custom timeout
const isReady = await client.waitForLocalEvaluationReady(10000) // 10 seconds
```

#### Remarks

Like isLocalEvaluationReady, this requires at least one loaded flag definition. If the
first load after the call returns no flags, the promise resolves to `false` without waiting for
the timeout. To react to every successful load, including empty ones, listen for the
`localEvaluationFlagsLoaded` event, which reports the number of loaded flags.

## Remote config

### `PostHog.getRemoteConfigPayload`

> **getRemoteConfigPayload**(`flagKey`): `Promise`\<`JsonType` \| `undefined`\>

Get the remote config payload for a feature flag.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `flagKey` | `string` | The feature flag key |

#### Returns

`Promise`\<`JsonType` \| `undefined`\>

Promise that resolves to:
- the payload, when the flag has one
- `null`, when the flag is disabled
- `undefined`, when the flag has no payload, or the request failed. A response with a status
  outside 200 to 299 emits a `RemoteConfigPayloadError` carrying the `statusCode` and `flagKey` on the
  client's `error` event; a network error, a timeout or an unreadable body emits the underlying error there.

#### Example

```ts
// Get remote config payload
const payload = await client.getRemoteConfigPayload('flag-key')
if (payload) {
  console.log('Remote config payload:', payload)
}
```

#### Throws

Error if neither `secretKey` nor `personalApiKey` is configured. Set `enableLocalEvaluation: false` when `secretKey` is only for remote config or email.

### `RemoteConfigPayloadError`

PostHog answered a `getRemoteConfigPayload` request with a status outside 200 to 299.

Emitted on the client's `error` event; the call itself resolves to `undefined`.
Branch on `statusCode`, for example `404` when the flag does not exist or is not a remote
config flag, versus `429` or `5xx` when the request should be tried again later.

#### Extends

- `Error`

#### Constructors

##### Constructor

> **new RemoteConfigPayloadError**(`flagKey`, `statusCode`): `RemoteConfigPayloadError`

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `flagKey` | `string` | The key of the flag whose payload was requested. |
| `statusCode` | `number` | The HTTP status PostHog answered with. |

###### Returns

`RemoteConfigPayloadError`

#### Properties

| Property | Modifier | Type | Default value | Description | Overrides |
| ------ | ------ | ------ | ------ | ------ | ------ |
| <a id="flagkey"></a> `flagKey` | `readonly` | `string` | `undefined` | The key of the flag whose payload was requested. | - |
| <a id="name-3"></a> `name` | `public` | `string` | `'RemoteConfigPayloadError'` | - | `Error.name` |
| <a id="statuscode-1"></a> `statusCode` | `readonly` | `number` | `undefined` | The HTTP status PostHog answered with. | - |

## Workload identity

### `WorkloadIdentityError`

A failed workload token exchange.

Flag evaluation and background polling never throw it. It reaches `workloadIdentity.onExchange` and
the logs, and the client's `error` event when a definitions refresh was skipped because of it.
It never contains the platform's token or the PostHog token.

#### Extends

- `Error`

#### Constructors

##### Constructor

> **new WorkloadIdentityError**(`params`): `WorkloadIdentityError`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `params` | `WorkloadIdentityErrorParams` |

###### Returns

`WorkloadIdentityError`

#### Properties

| Property | Modifier | Type | Default value | Description | Overrides |
| ------ | ------ | ------ | ------ | ------ | ------ |
| <a id="code-1"></a> `code` | `readonly` | `string` | `undefined` | PostHog's `error_code`, or its OAuth `error` when it sent no `error_code`, unchanged, so it can be a code not listed here. When PostHog sent neither, it is one of the client's own codes: - `subject_token_unavailable`: the token source failed, timed out, or returned an empty token. - `network_error`: the exchange request got no response, for example because it timed out. - `rate_limited`: PostHog answered 429. - `server_error`: PostHog answered 5xx, or 200 with a body the client can't read. - `exchange_rejected`: PostHog refused the exchange with another status. | - |
| <a id="details"></a> `details` | `readonly` | `Record`\<`string`, `unknown`\> | `undefined` | The other fields of PostHog's error response, such as the link that approves a pending request. Any token in them is redacted. | - |
| <a id="name-4"></a> `name` | `public` | `string` | `'WorkloadIdentityError'` | - | `Error.name` |
| <a id="statuscode-2"></a> `statusCode?` | `readonly` | `number` | `undefined` | The HTTP status of the exchange response, when there was one. | - |
| <a id="terminal"></a> `terminal` | `readonly` | `boolean` | `undefined` | Whether PostHog refused the exchange with a status other than 200, 429 or 5xx, so retrying soon won't help until something changes, such as a trusted workload. The client retries a terminal failure every 5 minutes, a 429 after its `Retry-After`, and any other failure with exponential backoff up to 5 minutes. | - |

### `fileSubjectToken`

> **fileSubjectToken**(`path`): `SubjectTokenSource`

A token source that reads the platform's OIDC token from the file at `path`, for `workloadIdentity`.

It reads the file on every exchange and trims surrounding whitespace, so a token the platform rotates in place is
always current. It ignores the audience, because the platform writes the token with the audience set in the
deployment, such as a Kubernetes projected volume's `audience`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `path` | `string` | The token file, such as `/var/run/secrets/posthog/token` |

#### Returns

`SubjectTokenSource`

#### Example

```ts
import { PostHog, fileSubjectToken } from 'posthog-node'

const client = new PostHog('phc_...', {
  host: 'https://us.i.posthog.com',
  workloadIdentity: {
    projectId: 12345,
    subjectToken: fileSubjectToken('/var/run/secrets/posthog/token'),
  },
})
```

### `gcpSubjectToken`

> **gcpSubjectToken**(): `SubjectTokenSource`

A token source that gets an identity token for the workload's default service account from the Google Cloud
metadata server, for `workloadIdentity`. It works on Compute Engine, Cloud Run, Cloud Functions and GKE.

#### Returns

`SubjectTokenSource`

#### Example

```ts
import { PostHog, gcpSubjectToken } from 'posthog-node'

const client = new PostHog('phc_...', {
  host: 'https://us.i.posthog.com',
  workloadIdentity: { projectId: 12345, subjectToken: gcpSubjectToken() },
})
```

### `SubjectTokenSource`

> **SubjectTokenSource** = (`audience`, `signal?`) => `string` \| `Promise`\<`string`\>

Returns a fresh OIDC token from the platform the app runs on, issued for `audience`: the exchange host,
such as `https://us.posthog.com`. The client calls it on every exchange and never caches the result.
Throw, or reject the promise, to report a failure.

`signal` aborts when the exchange times out or the client shuts down. Pass it to any request the source makes, so
that a stalled one doesn't keep the process running.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `audience` | `string` |
| `signal?` | `AbortSignal` |

#### Returns

`string` \| `Promise`\<`string`\>

### `WorkloadExchangeEvent`

> **WorkloadExchangeEvent** = \{ `error?`: `undefined`; `expiresAt`: `Date`; `nextRetry?`: `undefined`; \} \| \{ `error`: `WorkloadIdentityError`; `expiresAt?`: `undefined`; `nextRetry`: `Date`; \}

The outcome of one workload token exchange. `error` is set only when it failed.

#### Union Members

##### Type Literal

\{ `error?`: `undefined`; `expiresAt`: `Date`; `nextRetry?`: `undefined`; \}

| Name | Type | Description |
| ------ | ------ | ------ |
| `error?` | `undefined` | - |
| `expiresAt` | `Date` | When the new PostHog token expires. |
| `nextRetry?` | `undefined` | - |

***

##### Type Literal

\{ `error`: `WorkloadIdentityError`; `expiresAt?`: `undefined`; `nextRetry`: `Date`; \}

| Name | Type | Description |
| ------ | ------ | ------ |
| `error` | `WorkloadIdentityError` | Why the exchange failed. |
| `expiresAt?` | `undefined` | - |
| `nextRetry` | `Date` | The earliest time the client exchanges again. |

### `WorkloadIdentity`

Fetches local evaluation flag definitions with a short-lived PostHog token instead of a stored `secretKey`.

The client exchanges the OIDC token the platform issues to the workload, such as a Kubernetes projected
service account token, for a PostHog token, and refreshes it before it expires. An organization admin must add
a trusted workload that matches the workload. A failed exchange never stops flag evaluation: the client keeps the
definitions it has, keeps using its current token until that expires, and retries.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-allowhttp"></a> `allowHttp?` | `boolean` | Allows an `http` exchange host, such as `http://localhost:8010` during local development. The platform's token then travels unencrypted. It doesn't cover the client's `host`, whose scheme isn't checked. **Default** `false` |
| <a id="property-exchangehost"></a> `exchangeHost?` | `string` | The PostHog app host that exchanges tokens, such as `https://posthog.example.com`. The token source gets a token for this audience. Defaults to the client's `appHost`, or to the app host of a PostHog Cloud `host`. Set one of the two when `host` is not PostHog Cloud, such as an ingestion proxy, which must not receive the platform's token. Flag definitions requests still go to `host`, with the short-lived PostHog token, so use an `https` `host` that you trust with it. `exchangeHost` must be an origin without credentials, a path, a query or a fragment. |
| <a id="property-onexchange"></a> `onExchange?` | (`event`) => `void` | Called after every exchange with its outcome, for logs and metrics. It never receives a token. An error it throws is logged and changes nothing else. |
| <a id="property-projectid"></a> `projectId` | `string` \| `number` | The ID of the PostHog project the token is for, as a positive integer or a string of digits. |
| <a id="property-subjecttoken"></a> `subjectToken` | `SubjectTokenSource` | Where the platform's OIDC token comes from. Use `fileSubjectToken` for a token the platform writes to a file, `gcpSubjectToken` on Google Cloud, or your own function. |

### `WorkloadIdentityErrorParams`

| Property | Type |
| ------ | ------ |
| <a id="property-code-2"></a> `code` | `string` |
| <a id="property-details"></a> `details?` | `Record`\<`string`, `unknown`\> |
| <a id="property-message-3"></a> `message` | `string` |
| <a id="property-statuscode-2"></a> `statusCode?` | `number` |
| <a id="property-terminal"></a> `terminal?` | `boolean` |

## SDK utils

### `PostHog.metrics`

> **get** **metrics**(): `Metrics`

The `posthog.metrics` API: a statsd-style pre-aggregating metrics client — alpha.
Samples are folded into per-series aggregates in memory and flushed
periodically as one OTLP data point per series per window, so recording
from hot paths is cheap. Configure via the `metrics` client option.

##### Example

```ts
client.metrics.count('jobs.processed', 1, { attributes: { queue: 'default' } })
client.metrics.gauge('queue.depth', 42)
client.metrics.histogram('job.duration', 187, { unit: 'ms' })
```

##### Returns

`Metrics`

#### Description

The `posthog.metrics` API: a statsd-style pre-aggregating metrics client (count,
gauge, histogram) — alpha. Samples are folded into per-series aggregates in memory and flushed
periodically. Configure via the `metrics` client option.

### `PostHog.getContext`

> **getContext**(): `ContextData` \| `undefined`

Read the active `withContext()` data, or `undefined` outside a context (and always `undefined` on `posthog-node/edge`).

#### Returns

`ContextData` \| `undefined`

The current context data, or `undefined` if no context is active

#### Example

```ts
// Get current context within a withContext block
posthog.withContext({ distinctId: 'user_123' }, () => {
  const context = posthog.getContext()
  console.log(context?.distinctId) // 'user_123'
})
```

### `PostHog.getFeatureFlagEvaluationRuntime`

> **getFeatureFlagEvaluationRuntime**(`key`): `FeatureFlagEvaluationRuntime` \| `undefined`

Get where a locally loaded feature flag is meant to be evaluated.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |

#### Returns

`FeatureFlagEvaluationRuntime` \| `undefined`

The flag's evaluation runtime, or undefined when local evaluation has not loaded a
definition for this key

#### Remarks

Read from the definitions local evaluation already holds, so no request is made. A
definition that carries no runtime reports `all`, the default PostHog applies.

#### Example

```ts
const runtime = client.getFeatureFlagEvaluationRuntime('my-flag')
// Returns: 'client'
```

### `PostHog.getFeatureFlagKeysByEvaluationRuntime`

> **getFeatureFlagKeysByEvaluationRuntime**(`evaluationRuntime`): `string`[]

Get the keys of locally loaded flags that a runtime can evaluate.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `evaluationRuntime` | `FeatureFlagEvaluationRuntime` | The runtime to match |

#### Returns

`string`[]

The matching flag keys, in the order local evaluation loaded them. Empty when no
definitions are loaded

#### Remarks

A flag set to `all` suits either runtime, so it is returned for `client` and for `server`,
and asking for `all` returns every loaded flag. Use this to decide which flags to hand to a
browser when a backend serves flags to its own frontend.

#### Example

```ts
const clientKeys = client.getFeatureFlagKeysByEvaluationRuntime('client')
// Returns: ['web-banner', 'shared-copy']
```

### `PostHog.on`

> **on**(`event`, `cb`): () => `void`

Listens for an SDK event and returns a function that removes the listener.
The SDK does not throw for failures in background work, so listen for them on the `'error'` event.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `string` |
| `cb` | (...`args`) => `void` |

#### Returns

() => `void`

#### Example

```js
posthog.on('error', (err) => {
  console.error('PostHog had an error', err)
})
```

### `PostHog.overrideFeatureFlags`

> **overrideFeatureFlags**(`overrides`): `void`

Override feature flags locally. Useful for testing and local development.
Overridden flags take precedence over both local evaluation and remote evaluation.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `overrides` | `OverrideFeatureFlagsOptions` | Flag overrides configuration |

#### Returns

`void`

#### Example

```ts
// Clear all overrides
client.overrideFeatureFlags(false)

// Enable a list of flags (sets them to true)
client.overrideFeatureFlags(['flag-a', 'flag-b'])

// Set specific flag values/variants
client.overrideFeatureFlags({ 'my-flag': 'variant-a', 'other-flag': true })

// Set both flags and payloads
client.overrideFeatureFlags({
  flags: { 'my-flag': 'variant-a' },
  payloads: { 'my-flag': { discount: 20 } }
})
```

### `PostHog.registerOptions`

> **registerOptions**(`options`): `Promise`\<`void`\>

Register options that every event sent by this client carries.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options` | `V1EventOptions` | The options to add to every event |

#### Returns

`Promise`\<`void`\>

#### Remarks

Each event fills the options it left unset (missing or `null`) in this order: the event's own
`options`, then context options, then these, then the options the SDK adds (such as
`process_person_profile: false` for an event with no distinct id). `beforeSend` sees the
result and can change it. Values are sent to capture unchanged. Capture drops an event whose
option value it cannot read, so a bad value registered here drops every event.

A `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` or `$set_once`
event whose call leaves `process_person_profile` unset gets `true` instead of a value registered
here, unless its distinct id is generated.

#### Example

```ts
await client.registerOptions({ cookieless_mode: true })
```

### `PostHog.unregisterOptions`

> **unregisterOptions**(`key`): `Promise`\<`void`\>

Remove an option added with `registerOptions()` or the `superOptions` option.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The option name to remove |

#### Returns

`Promise`\<`void`\>

### `PostHog.withContext`

> **withContext**\<`T`\>(`data`, `fn`, `options?`): `T`

Run a function with request-scoped context using `AsyncLocalStorage` so state propagates down function calls and `await`.

By default, nested contexts inherit parent state while overriding keys locally without mutating the parent. Pass `{ fresh: true }` at request or job boundaries to clear inherited state, and pass `{ signal }` to end a context when an `AbortSignal` aborts.

Events and exceptions inherit `distinctId`, `sessionId` (`$session_id`, except `groupIdentify()`), `properties`, and `options`. `evaluateFlags()`, `getAllFlags()`, `getAllFlagsAndPayloads()`, and `getFeatureFlagResult()` read `distinctId` when omitted. Logs and spans inherit `distinctId` and `sessionId`. Pass a UUIDv7 `sessionId` (such as `x-posthog-session-id` from `posthog-js`) to link backend telemetry to Session Replay.

On `posthog-node/edge`, `withContext()` runs `fn` directly without `AsyncLocalStorage`, so nested calls won't see context data.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `Partial`\<`ContextData`\> | Context data to apply (`sessionId`, `distinctId`, `properties`, `options`) |
| `fn` | () => `T` | Function to run with the context |
| `options?` | `ContextOptions` | Context options (`fresh: true` to clear inherited state, `signal` to expire on abort) |

#### Returns

`T`

The return value of the function

#### Remarks

Context `properties` and `options` fill only what an event left unset: the event's own values win, and context values beat `register()`, `registerOptions()`, and SDK defaults. `beforeSend` sees the result and can change it.

On `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set`, and `$set_once` events, a context `process_person_profile` option applies only when the distinct ID is generated, and a `$process_person_profile` property never applies (see `registerOptions()`).

#### Example

```ts
posthog.withContext({ distinctId: 'user_123' }, () => {
  posthog.capture({ event: 'button clicked' })
})
```

### `FeatureFlagError`

> `const` **FeatureFlagError**: `object`

Error type constants for the $feature_flag_error property.

These values are sent in analytics events to track flag evaluation failures.
They should not be changed without considering impact on existing dashboards
and queries that filter on these values.

Error values:
  ERRORS_WHILE_COMPUTING: Server returned errorsWhileComputingFlags=true
  FLAG_MISSING: Requested flag not in API response
  EVALUATION_FAILED: Requested flag's remote record has no evaluated value
  LOCAL_EVALUATION_INCONCLUSIVE: Flag has a loaded local definition but local evaluation could not resolve it
  QUOTA_LIMITED: Rate/quota limit exceeded
  TIMEOUT: Request timed out
  CONNECTION_ERROR: Network connection failed
  apiError: HTTP error with status code (e.g., api_error_500)

#### Type Declaration

| Name | Type |
| ------ | ------ |
| <a id="property-apierror"></a> `apiError()` | (`status`) => `string` |
| <a id="property-connection_error"></a> `CONNECTION_ERROR` | `"connection_error"` |
| <a id="property-errors_while_computing"></a> `ERRORS_WHILE_COMPUTING` | `"errors_while_computing_flags"` |
| <a id="property-evaluation_failed"></a> `EVALUATION_FAILED` | `"evaluation_failed"` |
| <a id="property-flag_missing"></a> `FLAG_MISSING` | `"flag_missing"` |
| <a id="property-local_evaluation_inconclusive"></a> `LOCAL_EVALUATION_INCONCLUSIVE` | `"local_evaluation_inconclusive"` |
| <a id="property-quota_limited"></a> `QUOTA_LIMITED` | `"quota_limited"` |
| <a id="property-timeout"></a> `TIMEOUT` | `"timeout"` |
| <a id="property-unknown_error"></a> `UNKNOWN_ERROR` | `"unknown_error"` |

### `HTTP_SERVER_REQUEST_COUNT_METRIC`

> `const` **HTTP\_SERVER\_REQUEST\_COUNT\_METRIC**: `"http.server.request.count"` = `'http.server.request.count'`

Counter of requests served.

### `HTTP_SERVER_REQUEST_DURATION_METRIC`

> `const` **HTTP\_SERVER\_REQUEST\_DURATION\_METRIC**: `"http.server.request.duration"` = `'http.server.request.duration'`

Duration histogram, in seconds, using the OpenTelemetry HTTP semantic convention name.

### `uuidv7`

> `const` **uuidv7**: () => `string`

Generates a UUIDv7 string.

#### Returns

`string`

The 8-4-4-4-12 canonical hexadecimal string representation
("xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx").

### `cookieStateToProperties`

> **cookieStateToProperties**(`state`): `Record`\<`string`, `string`\> \| `undefined`

Converts cookie state into PostHog properties (e.g. `$session_id`, `$device_id`).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `state` | `PostHogCookieState` \| `null` |

#### Returns

`Record`\<`string`, `string`\> \| `undefined`

### `cookieStoreFromHeader`

> **cookieStoreFromHeader**(`cookieHeader`, `options?`): `CookieStore`

Adapts a raw `Cookie` header string into a CookieStore.

Pass `{ duplicatePrecedence: 'first' }` to match RFC 6265 §5.4 and browser
`document.cookie` ordering (more-specific paths first). Omit `options` or pass
`{ duplicatePrecedence: 'last' }` for the legacy last-wins behavior.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `cookieHeader` | `string` |
| `options?` | `CookieStoreFromHeaderOptions` |

#### Returns

`CookieStore`

### `createEventProcessor`

> **createEventProcessor**(`_posthog`, `options?`): (`event`) => `any`

Creates an event processor for the deprecated Sentry integration.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `_posthog` | `PostHogBackendClient` |
| `options?` | `SentryIntegrationOptions` |

#### Returns

(`event`) => `any`

#### Deprecated

This integration is deprecated and will be removed in a future major version. Use PostHog Error Tracking for Node instead:
https://posthog.com/docs/error-tracking/installation/node

### `getPostHogCookieName`

> **getPostHogCookieName**(`apiKey`): `string`

Returns the PostHog cookie name for the given API key.

PostHog-js stores state in a cookie named `ph_<sanitized_token>_posthog`.
The token is sanitized by replacing `+` with `PL`, `/` with `SL`, `=` with `EQ`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `apiKey` | `string` | The PostHog project API key |

#### Returns

`string`

The cookie name string

### `parsePostHogCookie`

> **parsePostHogCookie**(`cookieValue`): `PostHogCookieState` \| `null`

Parses a PostHog cookie value and extracts identity information.

The cookie value is a JSON object containing `distinct_id` and `$user_state`.
A user is considered identified if `$user_state` is `'identified'`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `cookieValue` | `string` | The raw cookie string value |

#### Returns

`PostHogCookieState` \| `null`

Parsed identity state, or null if the cookie is missing/invalid

### `readPostHogCookie`

> **readPostHogCookie**(`cookies`, `apiKey`): `PostHogCookieState` \| `null`

Reads and parses the PostHog cookie from a cookie store.

Compatible with Next.js `cookies()`, `request.cookies`, and any object
with a `get(name)` method that returns `{ value: string } | undefined`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `cookies` | `CookieStore` |
| `apiKey` | `string` |

#### Returns

`PostHogCookieState` \| `null`

### `serializePostHogCookie`

> **serializePostHogCookie**(`anonymousId`): `string`

Serializes an anonymous ID into the JSON format posthog-js expects.

When `distinct_id === $device_id`, posthog-js treats the user as anonymous.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `anonymousId` | `string` | The anonymous distinct ID to serialize |

#### Returns

`string`

JSON string suitable for the PostHog cookie value

### `setupExpressRequestContext`

> **setupExpressRequestContext**(`_posthog`, `app`): `void`

Register Express middleware that binds per-request PostHog context before your routes run.

Reads `x-posthog-session-id` and `x-posthog-distinct-id` headers (or the `posthog-js` cookie when `readPostHogCookie` is enabled) and attaches `$current_url` (without the query string), `$request_method`, `$request_path`, `$user_agent`, and `$ip` (first `x-forwarded-for` entry or `req.socket.remoteAddress`) to events in that request.

Tracing headers are untrusted client data, never authentication, so pass an authenticated `distinctId` explicitly for authorization or sensitive decisions. Client IP geolocation from `$ip` also requires `disableGeoip: false`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `_posthog` | `PostHogBackendClient` | PostHog client instance |
| `app` | \{ `use`: (`middleware`) => `unknown`; \} | Express app or router with `.use()` |
| `app.use` | (`middleware`) => `unknown` | - |

#### Returns

`void`

#### Example

```ts
import express from 'express'
import { PostHog, setupExpressErrorHandler, setupExpressRequestContext } from 'posthog-node'

const app = express()
const client = new PostHog('<ph_project_api_key>', { host: 'https://us.i.posthog.com' })

setupExpressRequestContext(client, app)
app.get('/', (_req, res) => {
  client.capture({ event: 'page_loaded' })
  res.send('ok')
})
setupExpressErrorHandler(client, app)
```

### `PostHogInterceptor`

NestJS interceptor from `posthog-node/nestjs` that isolates per-request PostHog context with `AsyncLocalStorage` and optionally captures controller exceptions.

Resolves `distinctId` in order: `getDistinctId(request)`, then `x-posthog-distinct-id` (or cookie when `readPostHogCookie` is enabled), then any outer `withContext()`. Attaches `$current_url` (without the query string), `$request_method`, `$request_path`, `$user_agent`, and `$ip`.

Tracing headers are untrusted client data, never authentication. Set `captureExceptions: true` (or `{ minStatusToCapture }`, default `500`) to capture errors with `$response_status_code`.

#### Example

```ts
import { PostHog } from 'posthog-node'
import { PostHogInterceptor } from 'posthog-node/nestjs'

const posthog = new PostHog('<ph_project_api_key>', { host: 'https://us.i.posthog.com' })
app.useGlobalInterceptors(new PostHogInterceptor(posthog, { captureExceptions: true }))
```

#### Implements

- `NestInterceptor`

#### Constructors

##### Constructor

> **new PostHogInterceptor**(`posthog`, `options?`): `PostHogInterceptor`

Create a NestJS interceptor bound to a PostHog client.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `posthog` | `PostHogBackendClient` | PostHog client instance |
| `options?` | `PostHogInterceptorOptions` | Exception capture and user ID resolution options |

###### Returns

`PostHogInterceptor`

#### Methods

##### intercept()

> **intercept**(`context`, `next`): `Observable`\<`any`\>

Wrap an incoming NestJS request in an isolated PostHog context.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `context` | `ExecutionContext` |
| `next` | `CallHandler` |

###### Returns

`Observable`\<`any`\>

## Types

### `ActionStepStringMatching`

> **ActionStepStringMatching** = *typeof* `ActionStepStringMatching`\[keyof *typeof* `ActionStepStringMatching`\]

Sync with plugin-server/src/types.ts

### `ActionStepType`

> **ActionStepType** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="event"></a> `event?` | `string` | - |
| <a id="href"></a> `href?` | `string` | - |
| <a id="href_matching"></a> `href_matching?` | `ActionStepStringMatching` | **Default** `ActionStepStringMatching.Exact` |
| <a id="properties"></a> `properties?` | `object`[] | Property filters for action step matching. |
| <a id="selector"></a> `selector?` | `string` | - |
| <a id="text"></a> `text?` | `string` | - |
| <a id="text_matching"></a> `text_matching?` | `ActionStepStringMatching` | **Default** `StringMatching.Exact` |
| <a id="url"></a> `url?` | `string` | - |
| <a id="url_matching"></a> `url_matching?` | `ActionStepStringMatching` | **Default** `StringMatching.Contains` |

### `AllFlagsOptions`

> **AllFlagsOptions** = `BaseFlagEvaluationOptions` & `object`

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `flagKeys?` | `string`[] | Restrict local evaluation, the `/flags` request, and the returned snapshot to these keys. An empty array returns an empty snapshot without evaluating flags; omitting this option evaluates all flags. `evaluateFlags()` falls back remotely when a requested key is missing from local definitions unless `onlyEvaluateLocally` is true. Remote evaluation responses are not cached, so a key missing both locally and remotely costs one `/flags` request per call. |

### `BaseFlagEvaluationOptions`

> **BaseFlagEvaluationOptions** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="disablegeoip"></a> `disableGeoip?` | `boolean` | Overrides the client's `disableGeoip` setting for this evaluation call. |
| <a id="groupproperties"></a> `groupProperties?` | `Record`\<`string`, `Properties`\> | Group properties keyed by group type for evaluating group-targeted flags. |
| <a id="grouppropertykeysknownabsent"></a> `groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | Group property keys you know each group doesn't have, by group type name. A key applies only to its own group type. Otherwise follows `personPropertyKeysKnownAbsent`, with the 1000-key limit applying to each group type's list. |
| <a id="groups"></a> `groups?` | `Record`\<`string`, `string`\> | Group types and keys to evaluate group-targeted flags against (for example `{ company: 'acme' }`). |
| <a id="onlyevaluatelocally"></a> `onlyEvaluateLocally?` | `boolean` | Skip remote fallback and omit flags that local definitions cannot resolve. |
| <a id="personproperties"></a> `personProperties?` | `Properties` | Person properties used instead of stored server properties. Include `$geoip_*` keys (such as `$geoip_country_code` and `$geoip_subdivision_1_code`) to evaluate GeoIP flags using the client's location. |
| <a id="personpropertykeysknownabsent"></a> `personPropertyKeysKnownAbsent?` | `string`[] | Person property keys you know this person doesn't have. Local evaluation treats a listed key as absent even when `personProperties` has a value for it, so `is_not_set` and the negated operators match and every other supported operator doesn't, without a `/flags` request. A filter with an operator the SDK can't evaluate locally, or with an operator that needs a value but has none, still falls back to `/flags`. The list is sent to `/flags` when evaluation falls back to it. At most 1000 keys, counting duplicates; a longer list throws an error and no flags are evaluated. |

### `BasicSurveyQuestion`

> **BasicSurveyQuestion** = `SurveyQuestionBase` & `object`

#### Type Declaration

| Name | Type |
| ------ | ------ |
| `type` | *typeof* `SurveyQuestionType.Open` |

### `BatchCodeEmailOptions`

> **BatchCodeEmailOptions** = `BatchEmailBase` & `CodeEmailForm` & `object` & `Without`\<`TemplateEmailForm`\>

#### Type Declaration

| Name | Type |
| ------ | ------ |
| `attachments?` | `never` |
| `bcc?` | `never` |
| `cc?` | `never` |

### `BatchEmailBase`

What every batch takes, whatever its form. The recipients, and what is per recipient, go in `recipients`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-distinctid"></a> `distinctId?` | `undefined` | - |
| <a id="property-idempotencykey"></a> `idempotencyKey?` | `undefined` | - |
| <a id="property-maxretries"></a> `maxRetries?` | `number` | Overrides the client's `emailRequestMaxRetries` for this batch. `0` turns retries off. |
| <a id="property-scheduledat"></a> `scheduledAt?` | `undefined` | - |
| <a id="property-to"></a> `to?` | `undefined` | - |

### `BatchEmailOptions`

> **BatchEmailOptions** = `BatchTemplateEmailOptions` \| `BatchCodeEmailOptions`

The email every recipient of `posthog.emails.batch()` gets: a template made in PostHog, or content from your code.
A batch takes no copies, files or schedule. Send those with `posthog.emails.send()`.

### `BatchEmailRecipient`

One recipient of `posthog.emails.batch()`, who gets their own email.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-distinctid-1"></a> `distinctId?` | `string` | The recipient's distinct ID in your product, as for `send()`. |
| <a id="property-idempotencykey-1"></a> `idempotencyKey?` | `string` | As for `send()`, 1 to 255 visible ASCII characters, and unique within the batch. Without it, the client makes a UUID, which the recipient's result returns. Pass a key derived from what the email is for, such as `digest:2026-11-23:user_1`, so sending the batch again queues no second email for a recipient PostHog already accepted. |
| <a id="property-templatedata"></a> `templateData?` | `Record`\<`string`, `unknown`\> | Only with `templateId`: values merged over the batch's `templateData` for this recipient. |
| <a id="property-to-1"></a> `to` | `string` | One recipient email address. |

### `BatchEmailRecipientResult`

> **BatchEmailRecipientResult** = `object` & (\{ `id`: `string`; `replayed`: `boolean`; `status`: `"queued"`; \} \| \{ `error`: `EmailError`; `id`: `string` \| `null`; `status`: `"failed"` \| `"unconfirmed"`; \})

What happened to one recipient of a batch:

- `queued`: PostHog queued the email.
- `failed`: PostHog didn't queue the email, and `error` says why.
- `unconfirmed`: the client can't tell whether PostHog queued the email, because the request went unanswered,
  PostHog answered that it couldn't tell either, such as `delivery_unavailable`, PostHog's error for the
  recipient carried no code, PostHog answered 409
  with any code but `batch_unavailable` (such as `idempotency_key_in_flight`, `idempotency_key_reused`, or no
  code), or PostHog refused a retry of a request it may have queued. `error` keeps
  the code and `statusCode` of PostHog's answer when PostHog answered (a 404 for the whole batch that names
  no field reads `not_found` when its code is missing, blank or `api_error`), with the client's own message and same-key `fix` in
  place of PostHog's text, and `id` is the message ID when PostHog named one.
  Send the recipient again, unchanged and with the same `idempotencyKey`, within 24 hours of the first request with
  that key: PostHog queues no second email for a key it has.

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `idempotencyKey` | `string` | The key the email went out with, yours or the one the client made. |
| `index` | `number` | The recipient's position in the `recipients` you passed. |
| `to` | `string` | - |

### `BatchEmailResponse`

> **BatchEmailResponse** = \{ `data`: `BatchEmailResult`; `error`: `null`; \} \| \{ `data`: `null`; `error`: `EmailError`; \}

What `posthog.emails.batch()` resolves to. Exactly one of `data` and `error` is set. The promise does not reject.
An `error` from the batch request, refused or unanswered, carries `error.results`.

### `BatchEmailResult`

What happened to each recipient of a batch, in the order you passed them.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-results"></a> `results` | `BatchEmailRecipientResult`[] |
| <a id="property-warnings"></a> `warnings` | `EmailWarning`[] |

### `BatchTemplateEmailOptions`

> **BatchTemplateEmailOptions** = `BatchEmailBase` & `TemplateEmailForm` & `Without`\<`CodeEmailFields` & `object`\>

### `BeforeSendFn`

> **BeforeSendFn** = (`event`) => `EventMessage` \| `null`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `EventMessage` |

#### Returns

`EventMessage` \| `null`

### `BeforeSendLogFn`

> **BeforeSendLogFn** = (`record`) => `CaptureLogOptions` \| `null`

Pre-send filter. Inspect, mutate, or drop a captured log record before it
enters the rate cap or the buffer. Return the (possibly transformed) record
to keep it; return `null` to drop it.

Configure as a single function or an array. Arrays form a left-to-right
chain: each function receives the previous function's return value, and a
`null` from any link short-circuits the chain and drops the record. A
function that throws also drops the record (the error is logged).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `record` | `CaptureLogOptions` |

#### Returns

`CaptureLogOptions` \| `null`

#### Example

**Redact secrets from log bodies**

```ts
logs: { beforeSend: (record) => ({ ...record, body: record.body.replace(/token=\S+/g, 'token=[REDACTED]') }) }
```

### `BeforeSendMetricFn`

> **BeforeSendMetricFn** = (`sample`) => `MetricSample` \| `null`

Pre-aggregation filter. Return the (possibly transformed) sample to keep
it; return `null` to drop it. Configure as a single function or an array
forming a left-to-right chain; a `null` from any link drops the sample and
a thrown error also drops it (the error is logged).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `sample` | `MetricSample` |

#### Returns

`MetricSample` \| `null`

#### Example

**Drop debug metrics in production**

```ts
metrics: { beforeSend: (m) => (m.name.startsWith('debug_') ? null : m) }
```

### `BeforeSpanSendFn`

> **BeforeSpanSendFn** = (`span`) => `SpanRecord` \| `null`

**`Experimental`**

Inspects, edits or drops a finished span. Return `null` to drop it.

The hook runs synchronously as part of `end()`; a returned promise is not
awaited and the span is dropped.

 Subject to change in a minor release.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `span` | `SpanRecord` |

#### Returns

`SpanRecord` \| `null`

### `CallHandler`

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-t"></a> `T` | `any` |

#### Methods

##### handle()

> **handle**(): `Observable`\<`T`\>

###### Returns

`Observable`\<`T`\>

### `CaptureDroppedEvent`

A single event the server explicitly rejected (`drop`).

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-details"></a> `details?` | `string` |
| <a id="property-uuid"></a> `uuid` | `string` |

### `CaptureEndpoint`

> **CaptureEndpoint** = *typeof* `ANALYTICS_CAPTURE_ENDPOINT` \| *typeof* `AI_CAPTURE_ENDPOINT`

### `CaptureErrorParams`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-cause"></a> `cause?` | `unknown` | The underlying transport/HTTP/parse failure, when the whole batch failed. |
| <a id="property-drops"></a> `drops` | `CaptureDroppedEvent`[] | Events the server rejected outright (billing/validation). |
| <a id="property-endpoint"></a> `endpoint` | `CaptureEndpoint` | The capture lane the batch was sent to. |
| <a id="property-requestid"></a> `requestId` | `string` | - |
| <a id="property-retryexhausted"></a> `retryExhausted` | `string`[] | UUIDs of events still pending `retry` after the attempt budget was exhausted, or lost to a batch-level failure. |

### `CaptureExceptionOptions`

> **CaptureExceptionOptions** = `object`

Options for `captureException()` and `captureExceptionImmediate()`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="distinctid"></a> `distinctId?` | `string` | The event's distinct id. Without one, the context distinct id is used, else a personless id. |
| <a id="flags"></a> `flags?` | `FeatureFlagEvaluations` | A `FeatureFlagEvaluations` snapshot to attach the same flag context as your other events. |
| <a id="level"></a> `level?` | `SeverityLevel` | The exception's severity, sent as `$exception_level`. An unknown value is ignored. **Default** `'error'` |
| <a id="options-1"></a> `options?` | `EventOptions` | Per-event options, as in `capture()`. |
| <a id="properties"></a> `properties?` | `Record`\<`string` \| `number`, `any`\> | Properties to add to the event. Exception properties the SDK or PostHog owns, such as `$exception_list` and `$exception_level`, are ignored: use `level` to set the level. |
| <a id="uuid"></a> `uuid?` | `string` | Overrides the generated event UUID. Must be a valid UUID. |

### `CaptureLogOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attributes"></a> `attributes?` | `LogAttributes` | Per-log attributes (request-specific context like order_id, duration_ms) |
| <a id="property-body"></a> `body` | `string` | The log message body (required) |
| <a id="property-level"></a> `level?` | `LogSeverityLevel` | Log severity level (default: 'info') |
| <a id="property-span_id"></a> `span_id?` | `string` | Span ID for correlation — 16 hex chars |
| <a id="property-trace_flags"></a> `trace_flags?` | `number` | W3C trace flags (default: 0) |
| <a id="property-trace_id"></a> `trace_id?` | `string` | Trace ID for correlation — 32 hex chars |

### `CaptureMetricOptions`

Options accepted by `posthog.metrics.count/gauge/histogram`.

#### Extended by

- `HistogramOptions`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attributes"></a> `attributes?` | `MetricAttributes` | Low-cardinality dimensions to filter and group by (e.g. route, plan, region). Each distinct combination is its own series. |
| <a id="property-unit"></a> `unit?` | `string` | Unit of the value (e.g. 'ms', 'byte'). Displayed in the Metrics UI and part of the series identity — the same name with two units is two series. |

### `Compression`

| Enumeration Member | Value |
| ------ | ------ |
| <a id="enumeration-member-base64"></a> `Base64` | `"base64"` |
| <a id="enumeration-member-gzipjs"></a> `GZipJS` | `"gzip-js"` |

### `ContextData`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-distinctid"></a> `distinctId?` | `string` | Distinct ID applied to events, flag evaluations, logs, and spans inside the context when not passed directly. |
| <a id="property-options"></a> `options?` | `V1EventOptions` | Options that fill the options an event left unset (missing or `null`). The event's own options win; these beat options from `registerOptions()`. A `process_person_profile` here does not reach `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` or `$set_once` events unless their distinct id is generated. |
| <a id="property-properties"></a> `properties?` | `Record`\<`string`, `any`\> | Properties that fill the keys an event left unset. The event's own values win. |
| <a id="property-sessionid"></a> `sessionId?` | `string` | Session ID (UUIDv7) attached as `$session_id` on events and `sessionId` on logs and spans inside the context. |

### `ContextOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-fresh"></a> `fresh?` | `boolean` | If true, replaces the current context entirely. If false, merges with the existing context (new values override existing ones). **Default** `false` |
| <a id="property-signal"></a> `signal?` | `AbortSignal` | Ends this context and its inherited scopes when aborted, without cancelling the callback. An already aborted signal starts no active context. A fresh context has an independent lifetime. |

### `CookieStore`

Minimal cookie-reading interface compatible with Next.js `cookies()`,
`request.cookies`, and plain objects.

#### Methods

##### get()

> **get**(`name`): \{ `value`: `string`; \} \| `undefined`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

###### Returns

\{ `value`: `string`; \} \| `undefined`

##### getAll()?

> `optional` **getAll**(`name`): readonly `object`[]

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

###### Returns

readonly `object`[]

### `CookieStoreFromHeaderOptions`

Options for cookieStoreFromHeader.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-duplicateprecedence"></a> `duplicatePrecedence?` | `"first"` \| `"last"` | Which value `get()` returns when the same cookie name appears more than once in a `Cookie` header. - `'first'` matches RFC 6265 §5.4 and browser `document.cookie` ordering, where more-specific paths appear first. - `'last'` preserves the existing last-wins default for backwards compatibility. `getAll()` always returns every occurrence in header order regardless of this setting. **Default** `'last'` |

### `EmailReactRenderer`

Renders `react` sends: the `@react-email/render` module, or an object with its `render` and
`toPlainText`.

#### Methods

##### render()

> **render**(`element`): `Promise`\<`string`\>

Renders a React element to HTML. Typed as `any` because `@react-email/render` takes
`React.ReactNode`, which posthog-node doesn't depend on.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `element` | `any` |

###### Returns

`Promise`\<`string`\>

##### toPlainText()

> **toPlainText**(`html`): `string`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `html` | `string` |

###### Returns

`string`

### `EndBranching`

> **EndBranching** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="type"></a> `type` | *typeof* `SurveyQuestionBranchingType.End` |

### `EvaluationReason`

> **EvaluationReason** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="code"></a> `code` | `string` \| `undefined` |
| <a id="condition_index"></a> `condition_index` | `number` \| `undefined` |
| <a id="description"></a> `description` | `string` \| `undefined` |

### `EventMessage`

> **EventMessage** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="_originatedfromcaptureexception"></a> `_originatedFromCaptureException?` | `boolean` | Internal flag set by captureException() to indicate this $exception event originated from the proper exception capture path. Used to warn users who call capture() with '$exception' directly. |
| <a id="disablegeoip-1"></a> `disableGeoip?` | `boolean` | Overrides the client's `disableGeoip` setting for this event. |
| <a id="distinctid-1"></a> `distinctId?` | `string` | The event's distinct ID. When missing, empty, or whitespace, uses `withContext()`, else generates a UUIDv7 and sets `options.process_person_profile: false`. |
| <a id="event"></a> `event` | `string` | Event name (such as `'order_placed'` or `'$pageview'`). Must be 200 UTF-8 bytes or fewer. |
| <a id="flags-1"></a> `flags?` | `FeatureFlagEvaluations` | Attach feature flag values evaluated via `posthog.evaluateFlags()` to this event. Prefer this over `sendFeatureFlags` so the event carries the exact values your code branched on without a hidden `/flags` request. |
| <a id="groups-1"></a> `groups?` | `Record`\<`string`, `string` \| `number`\> | Group types and keys to associate with this event (for example `{ company: 'acme' }`, up to 5 per project). |
| <a id="options-2"></a> `options?` | `EventOptions` | Processing options sent with this event to capture v1. |
| <a id="properties-1"></a> `properties?` | `Record`\<`string` \| `number`, `any`\> | Event properties (also accepts `$set`, `$set_once`, and `$current_url`). |
| <a id="sendfeatureflags"></a> ~~`sendFeatureFlags?`~~ | `boolean` \| `SendFeatureFlagsOptions` | **Deprecated** Use the `flags` option with a `FeatureFlagEvaluations` object obtained from `posthog.evaluateFlags()` instead. `sendFeatureFlags` fires a separate `/flags` request on capture and may return different values than the ones the code branched on. |
| <a id="timestamp"></a> `timestamp?` | `Date` | If provided, overrides the auto-generated timestamp. UTC is preferred; non-UTC input is converted to UTC. |
| <a id="uuid-1"></a> `uuid?` | `string` | If provided overrides the auto-generated event UUID. Must be a valid UUID. |

### `EventOptions`

> **EventOptions** = `V1EventOptions`

Processing options sent with an event to capture v1.

### `ExceptionCaptureOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-minstatustocapture"></a> `minStatusToCapture?` | `number` | Minimum HTTP status code to capture. Exceptions with a lower status (e.g. 4xx) are skipped. **Default** `500` |

### `ExceptionRateLimiterConfig`

Shared configuration for the error tracking burst-protection rate limiter.

Burst protection is scoped **per exception type** — the limiter is keyed by exception type, so
each distinct `$exception` type gets its own token bucket and there is no aggregate cap across
all types. It applies only to autocaptured exceptions; manual `captureException` calls are
never rate limited. These options let customers with high-cardinality exception types tune the
per-type allowance, and are shared between the browser and Node SDKs.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-exceptionratelimiterbucketsize"></a> `exceptionRateLimiterBucketSize?` | `number` | ADVANCED: alters the bucket size for the error tracking rate limiter's token bucket. Normally only altered alongside PostHog support guidance. Accepts values between 0 and 100. **Default** `10` |
| <a id="property-exceptionratelimiterrefillrate"></a> `exceptionRateLimiterRefillRate?` | `number` | ADVANCED: alters the refill rate for the error tracking rate limiter's token bucket. Normally only altered alongside PostHog support guidance. Accepts values between 0 and 100. **Default** `1` |

### `ExecutionContext`

##### switchToHttp()

> **switchToHttp**(): `HttpArgumentsHost`

###### Returns

`HttpArgumentsHost`

### `ExpressErrorMiddleware`

> **ExpressErrorMiddleware** = (`error`, `req`, `res`, `next`) => `void`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `error` | `MiddlewareError` |
| `req` | `Request` |
| `res` | `Response` |
| `next` | (`error`) => `void` |

#### Returns

`void`

### `ExpressMiddleware`

> **ExpressMiddleware** = (`req`, `res`, `next`) => `void`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `req` | `Request` |
| `res` | `Response` |
| `next` | () => `void` |

#### Returns

`void`

### `FeatureFlagBucketingIdentifier`

> **FeatureFlagBucketingIdentifier** = `"distinct_id"` \| `"device_id"` \| `""` \| `null`

### `FeatureFlagCondition`

> **FeatureFlagCondition** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="aggregation_group_type_index"></a> `aggregation_group_type_index?` | `number` \| `null` |
| <a id="properties-2"></a> `properties` | `FlagProperty`[] |
| <a id="rollout_percentage"></a> `rollout_percentage?` | `number` |
| <a id="variant"></a> `variant?` | `string` |

### `FeatureFlagDetail`

> **FeatureFlagDetail** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="enabled"></a> `enabled` | `boolean` |
| <a id="failed"></a> `failed?` | `boolean` |
| <a id="key-1"></a> `key` | `string` |
| <a id="metadata"></a> `metadata` | `FeatureFlagMetadata` \| `undefined` |
| <a id="reason"></a> `reason` | `EvaluationReason` \| `undefined` |
| <a id="variant"></a> `variant` | `string` \| `undefined` |

### `FeatureFlagErrorType`

> **FeatureFlagErrorType** = *typeof* `FeatureFlagError`\[`Exclude`\<keyof *typeof* `FeatureFlagError`, `"apiError"`\>\] \| `ReturnType`\<*typeof* `apiError`\> \| `string`

### `FeatureFlagEvaluationRuntime`

> **FeatureFlagEvaluationRuntime** = `"all"` \| `"client"` \| `"server"`

Where a feature flag is meant to be evaluated. Set per flag in PostHog and carried on
every locally cached flag definition. `all` means the flag suits both client-side and
server-side evaluation, so it matches either runtime.

### `FeatureFlagMetadata`

> **FeatureFlagMetadata** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="description-1"></a> `description` | `string` \| `undefined` | - |
| <a id="has_experiment"></a> `has_experiment?` | `boolean` | Whether the flag is linked to an experiment. Absent when the server does not report it. |
| <a id="id"></a> `id` | `number` \| `undefined` | - |
| <a id="payload-1"></a> `payload` | `string` \| `undefined` | - |
| <a id="version"></a> `version` | `number` \| `undefined` | - |

### `FeatureFlagOverrideOptions`

> **FeatureFlagOverrideOptions** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="flags-2"></a> `flags?` | `false` \| `string`[] \| `Record`\<`string`, `FeatureFlagValue`\> | Flag overrides. Can be: - `false` to clear flag overrides - `string[]` to enable a list of flags - `Record<string, FeatureFlagValue>` to set specific values/variants |
| <a id="payloads"></a> `payloads?` | `false` \| `Record`\<`string`, `JsonType`\> | Payload overrides for flags. - `false` to clear payload overrides - `Record<string, JsonType>` to set specific payloads |

### `FeatureFlagResult`

> **FeatureFlagResult** = `object`

Result of evaluating a feature flag, including its value and payload.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="enabled"></a> `enabled` | `boolean` | Whether the returned feature flag evaluation is enabled. `false` is a conclusive off result. |
| <a id="key"></a> `key` | `string` | - |
| <a id="payload"></a> `payload` | `JsonType` \| `undefined` | - |
| <a id="reason"></a> `reason?` | `string` | PostHog's evaluation explanation, when available. |
| <a id="reasoncode"></a> `reasonCode?` | `string` | Stable evaluation reason code, when available (for example, `flag_disabled`). |
| <a id="variant-1"></a> `variant` | `string` \| `undefined` | - |

### `FeatureFlagValue`

> **FeatureFlagValue** = `string` \| `boolean`

### `FlagDefinitionCacheData`

Represents the complete set of feature flag data needed for local evaluation.

This includes flag definitions, group type mappings, and cohort property groups.
Newly published data includes snake_case keys and camelCase aliases so existing
providers and older Node SDKs can continue to read the same cache.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-cohorts"></a> `cohorts` | `Record`\<`string`, `PropertyGroup`\> | Cohort property groups for local evaluation |
| <a id="property-flags"></a> `flags` | `PostHogFeatureFlag`[] | Array of feature flag definitions |
| <a id="property-group_type_mapping"></a> `group_type_mapping?` | `Record`\<`string`, `string`\> | Mapping of group type index to group name, using the flag-definitions endpoint's field name. |
| <a id="property-grouptypemapping"></a> `groupTypeMapping` | `Record`\<`string`, `string`\> | Legacy alias for group_type_mapping, retained for existing providers and cache readers. |
| <a id="property-minimal_flag_called_events"></a> `minimal_flag_called_events?` | `boolean` | Server-controlled gate for minimal `$feature_flag_called` events, from the top-level `minimal_flag_called_events` field of the flag-definitions payload. If this field, its legacy alias and `minimal_flag_called_events_keep` are all absent, full events are sent. |
| <a id="property-minimal_flag_called_events_keep"></a> `minimal_flag_called_events_keep?` | `string`[] | Event property keys that minimal `$feature_flag_called` events keep when the event has them, from the top-level `minimal_flag_called_events_keep` field of the flag-definitions payload. A non-empty list also turns minimal events on. Absent when the payload had no list. |
| <a id="property-minimalflagcalledevents"></a> `minimalFlagCalledEvents?` | `boolean` | Legacy alias for minimal_flag_called_events. |
| <a id="property-property_matching_version"></a> `property_matching_version?` | `number` | Top-level definitions matching version; absent in older caches means legacy matching. |
| <a id="property-propertymatchingversion"></a> `propertyMatchingVersion?` | `number` | Legacy alias for property_matching_version. |
| <a id="property-timezone"></a> `timezone?` | `string` | The project's timezone, an IANA name such as `Europe/Oslo`, from the top-level `timezone` field of the flag-definitions payload. Absent when the payload had none, as from older servers; local evaluation then does not know the project's timezone. |

### `FlagDefinitionCacheInput`

> **FlagDefinitionCacheInput** = `FlagDefinitionCacheData` \| `Omit`\<`FlagDefinitionCacheData`, `"groupTypeMapping"`\> & `object`

Cache reads accept endpoint-shaped snake_case data or older camelCase data.
When both forms are present, snake_case takes precedence.

### `FlagDefinitionCacheProvider`

Provider interface for caching feature flag definitions.

Implementations can use this to control when flag definitions are fetched
and how they're cached (Redis, database, filesystem, etc.).

This interface is designed for server-side environments where multiple workers
need to share flag definitions and coordinate fetching to reduce API calls.
Without a secretKey, personalApiKey or workloadIdentity, instances are cache-only readers: each refresh
reads cached definitions without calling shouldFetchFlagDefinitions or publishing data.
Instances with a credential coordinate fetching and publish fresh definitions.

All methods may throw errors - the poller will catch them, log them with `console.warn` and
emit them as `'error'` events, ensuring cache provider errors never break flag evaluation.
Async results of getFlagDefinitions, shouldFetchFlagDefinitions and onFlagDefinitionsReceived
must settle within 10 seconds. The poller treats a later result as a thrown error and does not
cancel the call.

The provider is called one call at a time. Until a call settles, including one the poller
stopped waiting for, later calls are not made and count as failed calls.

#### Example

```typescript
import type { FlagDefinitionCacheData, FlagDefinitionCacheInput, FlagDefinitionCacheProvider } from 'posthog-node'

class RedisFlagCache implements FlagDefinitionCacheProvider<FlagDefinitionCacheInput> {
  constructor(private redis: Redis, private teamKey: string) { }

  async getFlagDefinitions(): Promise<FlagDefinitionCacheInput | undefined> {
    const cached = await this.redis.get(`posthog:flags:${this.teamKey}`)
    return cached ? JSON.parse(cached) : undefined
  }

  async shouldFetchFlagDefinitions(): Promise<boolean> {
    // Acquire distributed lock - only one worker fetches
    const acquired = await this.redis.set(`posthog:flags:${this.teamKey}:lock`, '1', 'EX', 60, 'NX')
    return acquired === 'OK'
  }

  async onFlagDefinitionsReceived(data: FlagDefinitionCacheData): Promise<void> {
    await this.redis.set(`posthog:flags:${this.teamKey}`, JSON.stringify(data), 'EX', 300)
    await this.redis.del(`posthog:flags:${this.teamKey}:lock`)
  }

  async shutdown(): Promise<void> {
    await this.redis.del(`posthog:flags:${this.teamKey}:lock`)
  }
}
```

#### Type Parameters

| Type Parameter | Default type | Description |
| ------ | ------ | ------ |
| <a id="type-parameter-cachedata"></a> `CacheData` *extends* `FlagDefinitionCacheInput` | `FlagDefinitionCacheData` | The shape returned by cache reads. Use FlagDefinitionCacheInput to accept snake_case entries as well as legacy camelCase entries. |

#### Methods

##### getFlagDefinitions()

> **getFlagDefinitions**(): `CacheData` \| `Promise`\<`CacheData` \| `undefined`\> \| `undefined`

Retrieve cached flag definitions.

Called when the poller is refreshing in-memory flag definitions. If this returns undefined, null or
malformed data, throws an error, or returns an async result that does not settle within 10 seconds, the
poller will fetch fresh data from the PostHog API if no flag definitions are in memory and a
secretKey, personalApiKey or workloadIdentity is configured. Otherwise, existing in-memory definitions are
retained until the next refresh.

###### Returns

`CacheData` \| `Promise`\<`CacheData` \| `undefined`\> \| `undefined`

cached definitions if available, undefined (or null) if cache is empty

###### Throws

if an error occurs while accessing the cache (error will be logged)

##### onFlagDefinitionsReceived()

> **onFlagDefinitionsReceived**(`data`): `void` \| `Promise`\<`void`\>

Called after successfully receiving new flag definitions from PostHog.

Store the definitions in your cache backend here. This is called only
after a successful API response with valid flag data.

If this method throws, or an async result does not settle within 10 seconds, the error is
logged but flag definitions are still stored in memory, ensuring local evaluation can still
be performed.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `FlagDefinitionCacheData` | The complete flag definition data from PostHog |

###### Returns

`void` \| `Promise`\<`void`\>

###### Throws

if storage backend is unavailable (error will be logged)

##### shouldFetchFlagDefinitions()

> **shouldFetchFlagDefinitions**(): `boolean` \| `Promise`\<`boolean`\>

Determines whether this instance should fetch new flag definitions.

Called only when a secretKey, personalApiKey or workloadIdentity is configured. Cache-only readers
skip this method and read cached definitions directly on each refresh.
Use this to implement distributed coordination (e.g., via distributed locks)
to ensure only one credentialed instance fetches at a time in a multi-worker setup.

When multiple workers share a cache, typically only one should fetch while
others use cached data. Implementations can use Redis locks, database locks,
or other coordination mechanisms.

If this throws, or an async result does not settle within 10 seconds, the error is logged
and this instance fetches from PostHog.

###### Returns

`boolean` \| `Promise`\<`boolean`\>

true if this instance should fetch, false to skip and read cache

###### Throws

if coordination backend is unavailable (error will be logged, fetch continues)

##### shutdown()

> **shutdown**(): `void` \| `Promise`\<`void`\>

Called when the PostHog client shuts down.

Release any held locks, close connections, or clean up resources here.

Both sync and async cleanup are supported. Shutdown stops a flag definitions request in flight,
waits for the rest of a flag definition load in progress, then calls this; both share the
client shutdown timeout (default 30s), to prevent the process shutdown from hanging indefinitely. If a provider call
has still not settled by then, client shutdown doesn't wait for it: this is called once that
call settles, so it never overlaps another call, and gets 10 seconds. If that call never
settles, this is never called. It is called at most once, and no other method is called
after it.

###### Returns

`void` \| `Promise`\<`void`\>

Promise that resolves when cleanup is complete, or void for sync cleanup

### `FlagEvaluationOptions`

> **FlagEvaluationOptions** = `BaseFlagEvaluationOptions` & `object`

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `sendFeatureFlagEvents?` | `boolean` | Whether this call sends `$feature_flag_called`, overriding the client's `sendFeatureFlagEvent` option. |

### `FlagProperty`

> **FlagProperty** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="dependency_chain"></a> `dependency_chain?` | `string`[] |
| <a id="key-1"></a> `key` | `string` |
| <a id="negation"></a> `negation?` | `boolean` |
| <a id="operator"></a> `operator?` | `string` |
| <a id="type"></a> `type?` | `string` |
| <a id="value"></a> `value` | `FlagPropertyValue` |

### `FlagPropertyValue`

> **FlagPropertyValue** = `string` \| `number` \| (`string` \| `number`)[] \| `boolean`

### `GroupIdentifyMessage`

> **GroupIdentifyMessage** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="disablegeoip-2"></a> `disableGeoip?` | `boolean` | Overrides the client's `disableGeoip` setting for this event. |
| <a id="distinctid-2"></a> `distinctId?` | `string` | The event's distinct ID. When missing, empty, or whitespace, uses `withContext()`, then `$<groupType>_<groupKey>`. |
| <a id="groupkey"></a> `groupKey` | `string` | Unique identifier for the group within `groupType`. |
| <a id="grouptype"></a> `groupType` | `string` | Group type name (such as `'company'`). Projects support up to 5 group types. |
| <a id="options-3"></a> `options?` | `EventOptions` | Processing options sent with this event to capture v1. |
| <a id="properties-3"></a> `properties?` | `Record`\<`string` \| `number`, `any`\> | Group properties (`$group_set`). Set `name` for the display name in PostHog. |

### `HistogramOptions`

Options accepted by `posthog.metrics.histogram`.

#### Extends

- `CaptureMetricOptions`

#### Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-attributes-1"></a> `attributes?` | `MetricAttributes` | Low-cardinality dimensions to filter and group by (e.g. route, plan, region). Each distinct combination is its own series. | `CaptureMetricOptions`.`attributes` |
| <a id="property-bounds"></a> `bounds?` | `number`[] | Upper bucket boundaries, finite and strictly increasing. A value lands in the first bucket whose boundary is greater than or equal to it, and values above the last boundary land in an overflow bucket. Defaults to the OpenTelemetry defaults `[0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000]`. The first sample of a histogram (name and unit) fixes its bounds until the client resets. A later sample that passes different bounds is recorded in the fixed buckets and logs a warning, once per flush window. A sample with invalid bounds is dropped with a warning. The client fixes the bounds of at most `maxSeriesPerFlush` histograms. Past that limit, the client drops samples of a new histogram that pass bounds other than the defaults, and logs one warning. Each client fixes bounds on its own. PostHog stores one set of bounds per histogram series and reads every client's counts against it. Every client must therefore pass the same bounds for the same histogram. | - |
| <a id="property-unit-1"></a> `unit?` | `string` | Unit of the value (e.g. 'ms', 'byte'). Displayed in the Metrics UI and part of the series identity — the same name with two units is two series. | `CaptureMetricOptions`.`unit` |

### `HonoContextLike`

The slice of a Hono `Context` the middleware uses, so `hono` is not a dependency.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-error"></a> `error?` | `unknown` | Set by Hono when a handler threw and its error handler produced the response. |
| <a id="property-req"></a> `req` | `object` | - |
| `req.raw` | `Request` | - |
| `req.routePath` | `string` | - |
| <a id="property-res"></a> `res` | `Response` | - |

### `HttpArgumentsHost`

##### getRequest()

> **getRequest**\<`T`\>(): `T`

###### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-t-1"></a> `T` | `any` |

###### Returns

`T`

##### getResponse()

> **getResponse**\<`T`\>(): `T`

###### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-t-2"></a> `T` | `any` |

###### Returns

`T`

### `IdentifyMessage`

> **IdentifyMessage** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="disablegeoip-3"></a> `disableGeoip?` | `boolean` | Overrides the client's `disableGeoip` setting for this event. |
| <a id="distinctid-3"></a> `distinctId` | `string` | User distinct ID matching your frontend `posthog.identify()` call. |
| <a id="options-4"></a> `options?` | `EventOptions` | Processing options sent with this event to capture v1. |
| <a id="properties-4"></a> `properties?` | `Record`\<`string` \| `number`, `any`\> | Person properties to set directly, or via `$set`, `$set_once`, and `$anon_distinct_id`. |

### `InstrumentRequestOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-getroute"></a> `getRoute?` | (`request`, `response`) => `string` \| `undefined` | The matched route pattern (`/users/:id`), once the handler has run. Used to name the span and as the `http.route` metric attribute. Without it the span is named after the method only, so raw paths never become high-cardinality span names or metric series. |
| <a id="property-ignore"></a> `ignore?` | (`request`) => `boolean` | Skip instrumentation (health checks, for example). The handler still runs, with no span or metrics. |

### `IPostHog`

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-emails"></a> `emails` | `readonly` | `Emails` | **Description** The `posthog.emails` API: sends transactional email from PostHog templates or from content your code rendered, reads send status, and sets topic preferences. Needs `secretKey`. |
| <a id="property-metrics"></a> `metrics` | `readonly` | `Metrics` | **Description** The `posthog.metrics` API: a statsd-style pre-aggregating metrics client (count, gauge, histogram) — alpha. Samples are folded into per-series aggregates in memory and flushed periodically. Configure via the `metrics` client option. |

#### Methods

##### alias()

> **alias**(`data`): `void`

Queue a `$create_alias` event linking `alias` (the previous or secondary ID) to `distinctId` (the primary user ID).

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | \{ `alias`: `string`; `disableGeoip?`: `boolean`; `distinctId`: `string`; `options?`: `V1EventOptions`; \} | Primary `distinctId`, previous `alias`, and optional `disableGeoip` or `options` |
| `data.alias` | `string` | - |
| `data.disableGeoip?` | `boolean` | - |
| `data.distinctId` | `string` | - |
| `data.options?` | `V1EventOptions` | - |

###### Returns

`void`

##### aliasImmediate()

> **aliasImmediate**(`data`): `Promise`\<`void`\>

Send a `$create_alias` event immediately to link `alias` to `distinctId`.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | \{ `alias`: `string`; `disableGeoip?`: `boolean`; `distinctId`: `string`; `options?`: `V1EventOptions`; \} | Primary `distinctId`, previous `alias`, and optional `disableGeoip` or `options` |
| `data.alias` | `string` | - |
| `data.disableGeoip?` | `boolean` | - |
| `data.distinctId` | `string` | - |
| `data.options?` | `V1EventOptions` | - |

###### Returns

`Promise`\<`void`\>

##### capture()

> **capture**(`props`): `void`

Queue a custom event in memory to send asynchronously.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | Event payload including `event`, optional `distinctId`, `properties`, `groups`, `flags`, and `options` |

###### Returns

`void`

##### captureAi()

> **captureAi**(`props`): `string` \| `undefined`

Capture an AI event on the dedicated AI capture endpoint (`/i/v1/ai/events`).

Beta: the signature is stable, while operational limits (per-event size cap, batching, endpoint) may change without notice. Delivery is async. The payload is sent as given, except that an event whose properties exceed the per-event size cap is sent without its content properties.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | AI event payload including `event`, optional `distinctId`, `properties`, `groups`, `flags`, and `options` |

###### Returns

`string` \| `undefined`

The event UUID, or `undefined` when the client is disabled

##### captureAiImmediate()

> **captureAiImmediate**(`props`): `Promise`\<`string` \| `undefined`\>

Capture an AI event on the dedicated AI capture endpoint (`/i/v1/ai/events`) and wait for the send attempt to settle.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | AI event payload including `event`, optional `distinctId`, `properties`, `groups`, `flags`, and `options` |

###### Returns

`Promise`\<`string` \| `undefined`\>

The event UUID, or `undefined` when the client is disabled

##### captureException()

> **captureException**(`error`, `options?`): `void`

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `error` | `unknown` | The error to capture. |
| `options?` | `CaptureExceptionOptions` | Optional distinct id, properties, options, uuid, flags snapshot and level. |

###### Returns

`void`

###### Description

Capture an exception as a $exception event.

##### captureExceptionImmediate()

> **captureExceptionImmediate**(`error`, `options?`): `Promise`\<`void`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `error` | `unknown` | The error to capture. |
| `options?` | `CaptureExceptionOptions` | Optional distinct id, properties, options, uuid, flags snapshot and level. |

###### Returns

`Promise`\<`void`\>

###### Description

Capture an exception as a $exception event immediately.

##### captureImmediate()

> **captureImmediate**(`props`): `Promise`\<`void`\>

Capture an event and wait for the HTTP send attempt to settle. Use in short-lived runtimes where the process can freeze before a background flush.

Don't mix queued `capture()` and `captureImmediate()` when event order matters.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `props` | `EventMessage` | Event payload including `event`, optional `distinctId`, `properties`, `groups`, `flags`, and `options` |

###### Returns

`Promise`\<`void`\>

##### evaluateFlags()

###### Call Signature

> **evaluateFlags**(`options?`): `Promise`\<`FeatureFlagEvaluations`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation. `flagKeys` scopes local evaluation, the `/flags` request, and the returned snapshot. Missing local keys trigger fallback unless `onlyEvaluateLocally` is true. |

###### Returns

`Promise`\<`FeatureFlagEvaluations`\>

###### Description

Evaluate all feature flags for a user in a single call and return a
FeatureFlagEvaluations snapshot. Branch on `.isEnabled()` / `.getFlag()`,
then pass the same snapshot to `capture()` via the `flags` option so events carry
the exact flag values the code branched on.

Prefer this over calling `isFeatureEnabled()` / `getFeatureFlag()` repeatedly and
over `capture({ sendFeatureFlags: true })` — it avoids multiple `/flags` requests
per incoming request.

###### Example

```ts
const flags = await posthog.evaluateFlags('user_123', { personProperties: { plan: 'enterprise' } })
if (flags.isEnabled('new-dashboard')) {
  renderNewDashboard()
}
posthog.capture({ distinctId: 'user_123', event: 'page_viewed', flags })
```

Local evaluation resolves cached inactive definitions to `false`. Remote evaluation omits
globally inactive flags, so those keys are absent when no local definition is available.

###### Call Signature

> **evaluateFlags**(`distinctId`, `options?`): `Promise`\<`FeatureFlagEvaluations`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation. `flagKeys` scopes local evaluation, the `/flags` request, and the returned snapshot. Missing local keys trigger fallback unless `onlyEvaluateLocally` is true. |

###### Returns

`Promise`\<`FeatureFlagEvaluations`\>

###### Description

Evaluate all feature flags for a specific user.

##### getActiveSpan()

> **getActiveSpan**(): `Span` \| `null`

**`Experimental`**

###### Returns

`Span` \| `null`

###### Description

The span currently active on this async execution path, or null outside any
`withSpan` callback.
 Subject to change in a minor release.

##### getAllFlags()

###### Call Signature

> **getAllFlags**(`options?`): `Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | `AllFlagsOptions` |

###### Returns

`Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

###### Description

Get all feature flag values using distinctId from withContext().

###### Call Signature

> **getAllFlags**(`distinctId`, `options?`): `Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation |

###### Returns

`Promise`\<`Record`\<`string`, `FeatureFlagValue`\>\>

Promise that resolves to a record of flag keys and their values

###### Description

Get all feature flag values for a specific user.

##### getAllFlagsAndPayloads()

###### Call Signature

> **getAllFlagsAndPayloads**(`options?`): `Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | `AllFlagsOptions` |

###### Returns

`Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

###### Description

Get all feature flag values and payloads using distinctId from withContext().

###### Call Signature

> **getAllFlagsAndPayloads**(`distinctId`, `options?`): `Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `AllFlagsOptions` | Optional configuration for flag evaluation |

###### Returns

`Promise`\<`Partial`\<`Pick`\<`PostHogFlagsResponse`, `"featureFlags"` \| `"featureFlagPayloads"`\>\>\>

Promise that resolves to flags and payloads

###### Description

Get all feature flag values and payloads for a specific user.

##### getContext()

> **getContext**(): `ContextData` \| `undefined`

###### Returns

`ContextData` \| `undefined`

The current context data, or undefined if no context is set

###### Description

Get the current context data.

##### ~~getFeatureFlag()~~

> **getFeatureFlag**(`key`, `distinctId`, `options?`): `Promise`\<`FeatureFlagValue` \| `undefined`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | the unique key of your feature flag |
| `distinctId` | `string` | the current unique id |
| `options?` | \{ `groupProperties?`: `Record`\<`string`, `Properties`\>; `groupPropertyKeysKnownAbsent?`: `Record`\<`string`, `string`[]\>; `groups?`: `Record`\<`string`, `string`\>; `onlyEvaluateLocally?`: `boolean`; `personProperties?`: `Properties`; `personPropertyKeysKnownAbsent?`: `string`[]; `sendFeatureFlagEvents?`: `boolean`; \} | - |
| `options.groupProperties?` | `Record`\<`string`, `Properties`\> | - |
| `options.groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | - |
| `options.groups?` | `Record`\<`string`, `string`\> | - |
| `options.onlyEvaluateLocally?` | `boolean` | - |
| `options.personProperties?` | `Properties` | - |
| `options.personPropertyKeysKnownAbsent?` | `string`[] | - |
| `options.sendFeatureFlagEvents?` | `boolean` | - |

###### Returns

`Promise`\<`FeatureFlagValue` \| `undefined`\>

true or a variant string if the flag evaluates on, false if it conclusively evaluates off, or undefined if no result is available. Local evaluation resolves cached inactive definitions to false; remote evaluation omits globally inactive flags, leaving no result.

###### Description

PostHog feature flags (https://posthog.com/docs/features/feature-flags)
allow you to safely deploy and roll back new features. Once you've created a feature flag in PostHog,
you can use this method to check if the flag is on for a given user, allowing you to create logic to turn
features on and off for different user groups or individual users.

###### Deprecated

Use IPostHog.evaluateFlags and call `flags.getFlag(key)` on the
  returned snapshot. Will be removed in the next major version.

##### ~~getFeatureFlagPayload()~~

> **getFeatureFlagPayload**(`key`, `distinctId`, `matchValue?`, `options?`): `Promise`\<`JsonType` \| `undefined`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | the unique key of your feature flag |
| `distinctId` | `string` | the current unique id |
| `matchValue?` | `FeatureFlagValue` | The flag value previously obtained from calling `getFeatureFlag()`. Can be a string or boolean. To avoid extra network calls, pass this parameter when you can. |
| `options?` | \{ `groupPropertyKeysKnownAbsent?`: `Record`\<`string`, `string`[]\>; `onlyEvaluateLocally?`: `boolean`; `personPropertyKeysKnownAbsent?`: `string`[]; \} | - |
| `options.groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | - |
| `options.onlyEvaluateLocally?` | `boolean` | - |
| `options.personPropertyKeysKnownAbsent?` | `string`[] | - |

###### Returns

`Promise`\<`JsonType` \| `undefined`\>

payload of a json type object

###### Description

Retrieves payload associated with the specified flag and matched value that is passed in.

IMPORTANT: The `matchValue` parameter should be the value you previously obtained from `getFeatureFlag()`.
If matchValue isn't passed (or is undefined), this method will automatically call `getFeatureFlag()`
internally to fetch the flag value, which could result in a network call to the PostHog server if this flag can
not be evaluated locally. This means that omitting `matchValue` will potentially:
- Bypass local evaluation
- Count as an additional flag evaluation against your quota
- Impact performance due to the extra network request

Example usage:
```js
const flagValue = await client.getFeatureFlag('my-flag', distinctId);
const payload = await client.getFeatureFlagPayload('my-flag', distinctId, flagValue);
```

###### Deprecated

Use IPostHog.evaluateFlags and call `flags.getFlagPayload(key)` on
  the returned snapshot. Will be removed in the next major version.

##### getFeatureFlagResult()

###### Call Signature

> **getFeatureFlagResult**(`key`, `options?`): `Promise`\<`FeatureFlagResult` \| `undefined`\>

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `options?` | `FlagEvaluationOptions` |

###### Returns

`Promise`\<`FeatureFlagResult` \| `undefined`\>

###### Description

Get a feature flag result using distinctId from withContext().

###### Call Signature

> **getFeatureFlagResult**(`key`, `distinctId`, `options?`): `Promise`\<`FeatureFlagResult` \| `undefined`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The feature flag key |
| `distinctId` | `string` | The user's distinct ID |
| `options?` | `FlagEvaluationOptions` | Optional configuration for flag evaluation |

###### Returns

`Promise`\<`FeatureFlagResult` \| `undefined`\>

Promise that resolves to the flag result or undefined

###### Description

Get the result of evaluating a feature flag, including its value and payload.
This is more efficient than calling getFeatureFlag and getFeatureFlagPayload separately when you need both.

###### Example

```ts
const result = await client.getFeatureFlagResult('my-flag', 'user_123')
if (result) {
  console.log('Flag enabled:', result.enabled)
  console.log('Variant:', result.variant)
  console.log('Payload:', result.payload)
}
```

##### groupIdentify()

> **groupIdentify**(`data`): `void`

Queue a `$groupidentify` event to create or update group properties (up to 5 group types per project). Set `name` in `properties` for the UI display name.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `GroupIdentifyMessage` | Group identify payload with `groupType`, `groupKey`, optional `properties`, `distinctId`, and `options` |

###### Returns

`void`

##### groupIdentifyImmediate()

> **groupIdentifyImmediate**(`data`): `Promise`\<`void`\>

Send a `$groupidentify` event immediately and wait for the HTTP send attempt to settle.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `GroupIdentifyMessage` | Group identify payload with `groupType`, `groupKey`, optional `properties`, `distinctId`, and `options` |

###### Returns

`Promise`\<`void`\>

##### identify()

> **identify**(`data`): `void`

Queue an `$identify` event setting person properties for `distinctId`. Match the `distinctId` passed to frontend `posthog.identify()` so client and server activity join to one person.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `IdentifyMessage` | Identify payload with `distinctId` and optional `properties` (`$set`, `$set_once`, `$anon_distinct_id`) |

###### Returns

`void`

##### identifyImmediate()

> **identifyImmediate**(`data`): `Promise`\<`void`\>

Send an `$identify` event immediately and wait for the HTTP send attempt to settle.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `IdentifyMessage` | Identify payload with `distinctId` and optional `properties` (`$set`, `$set_once`, `$anon_distinct_id`) |

###### Returns

`Promise`\<`void`\>

##### ~~isFeatureEnabled()~~

> **isFeatureEnabled**(`key`, `distinctId`, `options?`): `Promise`\<`boolean` \| `undefined`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | the unique key of your feature flag |
| `distinctId` | `string` | the current unique id |
| `options?` | \{ `groupProperties?`: `Record`\<`string`, `Properties`\>; `groupPropertyKeysKnownAbsent?`: `Record`\<`string`, `string`[]\>; `groups?`: `Record`\<`string`, `string`\>; `onlyEvaluateLocally?`: `boolean`; `personProperties?`: `Properties`; `personPropertyKeysKnownAbsent?`: `string`[]; `sendFeatureFlagEvents?`: `boolean`; \} | - |
| `options.groupProperties?` | `Record`\<`string`, `Properties`\> | - |
| `options.groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | - |
| `options.groups?` | `Record`\<`string`, `string`\> | - |
| `options.onlyEvaluateLocally?` | `boolean` | - |
| `options.personProperties?` | `Properties` | - |
| `options.personPropertyKeysKnownAbsent?` | `string`[] | - |
| `options.sendFeatureFlagEvents?` | `boolean` | - |

###### Returns

`Promise`\<`boolean` \| `undefined`\>

true if the flag evaluates on, false if it conclusively evaluates off, or undefined if no result is available. Local evaluation resolves cached inactive definitions to false; remote evaluation omits globally inactive flags, leaving no result.

###### Description

PostHog feature flags (https://posthog.com/docs/features/feature-flags)
allow you to safely deploy and roll back new features. Once you've created a feature flag in PostHog,
you can use this method to check if the flag is on for a given user, allowing you to create logic to turn
features on and off for different user groups or individual users.

###### Deprecated

Use IPostHog.evaluateFlags and call `flags.isEnabled(key)` on the
  returned snapshot. Will be removed in the next major version.

##### isLocalEvaluationReady()

> **isLocalEvaluationReady**(): `boolean`

###### Returns

`boolean`

true if local evaluation is ready, false if it's not.

###### Description

Returns true if local evaluation is ready, false if it's not.

##### overrideFeatureFlags()

> **overrideFeatureFlags**(`overrides`): `void`

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `overrides` | `OverrideFeatureFlagsOptions` | Flag overrides configuration |

###### Returns

`void`

###### Description

Override feature flags locally. Useful for testing and local development.
Overridden flags take precedence over both local evaluation and remote evaluation.

###### Example

```ts
// Clear all overrides
posthog.overrideFeatureFlags(false)

// Enable a list of flags (sets them to true)
posthog.overrideFeatureFlags(['flag-a', 'flag-b'])

// Set specific flag values/variants
posthog.overrideFeatureFlags({ 'my-flag': 'variant-a', 'other-flag': true })

// Set both flags and payloads
posthog.overrideFeatureFlags({
  flags: { 'my-flag': 'variant-a' },
  payloads: { 'my-flag': { discount: 20 } }
})
```

##### reloadFeatureFlags()

> **reloadFeatureFlags**(): `Promise`\<`void`\>

###### Returns

`Promise`\<`void`\>

###### Description

Force an immediate reload of the polled feature flags. Please note that they are
already polled automatically at a regular interval.

##### setPersonProperties()

> **setPersonProperties**(`data`): `void`

Queue a `$set` event to set or set-once properties on a person profile.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `SetPersonPropertiesMessage` | Distinct ID and properties (`properties` for `$set`, `propertiesOnce` for `$set_once`) |

###### Returns

`void`

##### shutdown()

> **shutdown**(`shutdownTimeoutMs?`): `Promise`\<`void`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `shutdownTimeoutMs?` | `number` | The shutdown timeout, in milliseconds. Defaults to 30000 (30s). |

###### Returns

`Promise`\<`void`\>

###### Description

Flushes the events still in the queue and clears the feature flags poller to allow for
a clean shutdown.

##### startSpan()

> **startSpan**(`name`, `options?`): `Span`

**`Experimental`**

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `options?` | `StartSpanOptions` |

###### Returns

`Span`

###### Description

Starts a span without making it active, for work that can't wrap a callback.
Prefer `withSpan`. Always returns a handle — an inert one when tracing is off — so calling
code never has to branch.
 Subject to change in a minor release.

##### unsetPersonProperties()

> **unsetPersonProperties**(`data`): `void`

Queue a `$set` event carrying `$unset` to remove properties from a person profile.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `UnsetPersonPropertiesMessage` | Distinct ID and property key or array of keys to remove |

###### Returns

`void`

##### waitForLocalEvaluationReady()

> **waitForLocalEvaluationReady**(`timeoutMs?`): `Promise`\<`boolean`\>

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `timeoutMs?` | `number` | Maximum time to wait in milliseconds. Defaults to 30 seconds. |

###### Returns

`Promise`\<`boolean`\>

A promise that resolves to true if local evaluation is ready, false if the timeout was reached.

###### Description

Waits for local evaluation to be ready, with an optional timeout.

##### withContext()

> **withContext**\<`T`\>(`data`, `fn`, `options?`): `T`

###### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-3"></a> `T` |

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `data` | `Partial`\<`ContextData`\> | Context data to apply (sessionId, distinctId, properties, options) |
| `fn` | () => `T` | Function to run with the context |
| `options?` | `ContextOptions` | Context options (fresh) |

###### Returns

`T`

The return value of the function

###### Description

Run a function with specific context that will be applied to all events captured within that context.

##### withSpan()

###### Call Signature

> **withSpan**\<`T`\>(`name`, `fn`): `T`

**`Experimental`**

###### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-4"></a> `T` |

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `fn` | (`span`) => `T` |

###### Returns

`T`

###### Description

Runs a callback with a span active for its duration and ends the span at return
(sync) or settle (async). Spans started inside nest automatically; a throw or rejection is
recorded on the span and rethrown unchanged.
 Subject to change in a minor release.

###### Call Signature

> **withSpan**\<`T`\>(`name`, `options`, `fn`): `T`

###### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-5"></a> `T` |

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `options` | `StartSpanOptions` |
| `fn` | (`span`) => `T` |

###### Returns

`T`

### `JsonType`

> **JsonType** = `string` \| `number` \| `boolean` \| `null` \| \{\[`key`: `string`\]: `JsonType`; \} \| `JsonType`[] \| `JsonType`[]

### `LinkSurveyQuestion`

> **LinkSurveyQuestion** = `SurveyQuestionBase` & `object`

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `hideButton?` | `boolean` | Hides the button, so the survey shows only its text and a close button. Honored only when this is the survey's one question and the survey shows a close button: a web popup or the React Native survey modal. Inline web surveys, and SDKs without support for it, keep the button. |
| `link?` | `string` \| `null` | - |
| `type` | *typeof* `SurveyQuestionType.Link` | - |

### `LogAttributes`

> **LogAttributes** = `Record`\<`string`, `LogAttributeValue`\>

### `LogAttributeValue`

> **LogAttributeValue** = `string` \| `number` \| `boolean` \| `null` \| `undefined` \| `unknown`[] \| `Record`\<`string`, `unknown`\>

### `Logger`

Per-level convenience logger. Each method captures a structured log record
at the corresponding severity, equivalent to
`posthog.captureLog({ body, level, attributes })`.

#### Example

```ts
posthog.logger.info('checkout completed', { order_id: 'ord_789' })
posthog.logger.error('payment failed', { code: 'E001' })
```

#### Methods

##### debug()

> **debug**(`body`, `attributes?`): `void`

Debug-level detail. Verbose, only useful while diagnosing.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

###### Returns

`void`

##### error()

> **error**(`body`, `attributes?`): `void`

Error. Operation failed; the app may continue.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

###### Returns

`void`

##### fatal()

> **fatal**(`body`, `attributes?`): `void`

Fatal. Operation failed; the app likely cannot continue.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

###### Returns

`void`

##### info()

> **info**(`body`, `attributes?`): `void`

Informational. Normal app events worth recording.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

###### Returns

`void`

##### trace()

> **trace**(`body`, `attributes?`): `void`

Lowest severity. Trace-level diagnostic detail.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

###### Returns

`void`

##### warn()

> **warn**(`body`, `attributes?`): `void`

Warning. Something unexpected but non-fatal.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

###### Returns

`void`

### `LogSeverityLevel`

> **LogSeverityLevel** = `"trace"` \| `"debug"` \| `"info"` \| `"warn"` \| `"error"` \| `"fatal"`

Log capture types

### `MetricAttributes`

> **MetricAttributes** = `Record`\<`string`, `MetricAttributeValue`\>

### `MetricAttributeValue`

> **MetricAttributeValue** = `string` \| `number` \| `boolean`

Metric attribute values are restricted to scalars. Every distinct
attribute-value combination creates a new metric series, so high-cardinality
values (user IDs, request IDs, URLs) must not be used as attributes — put
those on logs or events instead.

### `Metrics`

The public `posthog.metrics` API.

#### Example

```ts
posthog.metrics.count('orders_created', 1)
posthog.metrics.gauge('active_connections', 42)
posthog.metrics.histogram('api_latency', 187, { unit: 'ms' })
```

#### Methods

##### count()

> **count**(`name`, `value?`, `options?`): `void`

Add to a counter — things that only go up (orders, clicks, API calls). Value defaults to 1.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `value?` | `number` |
| `options?` | `CaptureMetricOptions` |

###### Returns

`void`

##### flush()

> **flush**(): `Promise`\<`void`\>

Send everything aggregated so far without waiting for the flush interval.

###### Returns

`Promise`\<`void`\>

##### gauge()

> **gauge**(`name`, `value`, `options?`): `void`

Record the current value of something that goes up and down (queue depth, connections).

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `value` | `number` |
| `options?` | `CaptureMetricOptions` |

###### Returns

`void`

##### histogram()

> **histogram**(`name`, `value`, `options?`): `void`

Record one observation of a distribution (latency, payload size).

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `value` | `number` |
| `options?` | `HistogramOptions` |

###### Returns

`void`

### `MetricSample`

A captured metric as seen by `beforeSend`, before aggregation. Mutating
`name`, `value`, `unit`, `attributes`, or `bounds` changes what gets aggregated;
returning `null` drops the sample.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attributes-1"></a> `attributes?` | `MetricAttributes` | - |
| <a id="property-bounds"></a> `bounds?` | `number`[] | Histogram bucket boundaries. See HistogramOptions.bounds. Only histograms use them. |
| <a id="property-name-2"></a> `name` | `string` | - |
| <a id="property-type-4"></a> `type` | `MetricType` | - |
| <a id="property-unit"></a> `unit?` | `string` | - |
| <a id="property-value-3"></a> `value` | `number` | - |

### `MetricsConfig`

Options for the posthog.metrics API (count, gauge, histogram).
Shared by every SDK; browser-only options live in `BrowserMetricsConfig`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-beforesend"></a> `beforeSend?` | `BeforeSendMetricFn` \| `BeforeSendMetricFn`[] | Pre-aggregation filter for metric samples, as a single function or a left-to-right chain. Each function inspects, mutates, or drops a sample (return `null` to drop) before it is aggregated. |
| <a id="property-environment"></a> `environment?` | `string` | The deployment environment for metric series (e.g. 'production', 'staging'). Maps to the OTel resource attribute 'deployment.environment'. |
| <a id="property-flushintervalms"></a> `flushIntervalMs?` | `number` | How often the aggregated window is flushed, in milliseconds. Samples are folded into per-series aggregates in memory between flushes — one data point per series per window, no matter how many calls. The browser SDK defaults to 60000: every tab of an app writes to the same series, so a longer window keeps busy series under the backend's per-series point limit. **Default** `10000 (60000 in the browser)` |
| <a id="property-maxseriesperflush"></a> `maxSeriesPerFlush?` | `number` | Cardinality guardrail: maximum distinct series (name + type + unit + attribute combination) held per flush window. Samples for series beyond the cap are dropped with a single warning per window. **Default** `1000` |
| <a id="property-resourceattributes"></a> `resourceAttributes?` | `MetricAttributes` | Additional resource attributes applied to every metrics batch. These describe the service/deployment, not individual series. Named fields (serviceName, environment, serviceVersion) are set first; resourceAttributes can override them. **Example** `{ 'host.name': 'web-01', 'cloud.region': 'us-east-1' }` |
| <a id="property-servicename"></a> `serviceName?` | `string` | The service name for metric series. Maps to the OTel resource attribute 'service.name'. **Default** `'unknown_service'` |
| <a id="property-serviceversion"></a> `serviceVersion?` | `string` | The service version for metric series (e.g. '1.2.3'). Maps to the OTel resource attribute 'service.version'. |

### `MetricType`

> **MetricType** = `"count"` \| `"gauge"` \| `"histogram"`

### `MiddlewareError`

- `Error`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-output"></a> `output?` | `object` |
| `output.statusCode?` | `string` \| `number` |
| <a id="property-status"></a> `status?` | `string` \| `number` |
| <a id="property-status_code"></a> `status_code?` | `string` \| `number` |
| <a id="property-statuscode-1"></a> `statusCode?` | `string` \| `number` |

### `MultipleSurveyQuestion`

> **MultipleSurveyQuestion** = `SurveyQuestionBase` & `object`

#### Type Declaration

| Name | Type |
| ------ | ------ |
| `choices` | `string`[] |
| `hasOpenChoice?` | `boolean` |
| `shuffleOptions?` | `boolean` |
| `skipSubmitButton?` | `boolean` |
| `type` | *typeof* `SurveyQuestionType.SingleChoice` \| *typeof* `SurveyQuestionType.MultipleChoice` |

### `NextQuestionBranching`

> **NextQuestionBranching** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="type-2"></a> `type` | *typeof* `SurveyQuestionBranchingType.NextQuestion` |

### `OverrideFeatureFlagsOptions`

> **OverrideFeatureFlagsOptions** = `false` \| `string`[] \| `Record`\<`string`, `FeatureFlagValue`\> \| `FeatureFlagOverrideOptions`

Options for overriding feature flags.

Supports multiple formats:
- `false` - Clear all overrides
- `string[]` - Enable a list of flags (sets them to `true`)
- `Record<string, FeatureFlagValue>` - Set specific flag values/variants
- `FeatureFlagOverrideOptions` - Set both flag values and payloads

### `PostHogCookieState`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-deviceid"></a> `deviceId?` | `string` | - |
| <a id="property-distinctid-2"></a> `distinctId` | `string` | - |
| <a id="property-isidentified"></a> `isIdentified` | `boolean` | - |
| <a id="property-sessionid"></a> `sessionId?` | `string` | - |
| <a id="property-sessionlastactivitytimestamp"></a> `sessionLastActivityTimestamp?` | `number` | When the session last had activity (`$sesid[0]`), in milliseconds since the Unix epoch. |
| <a id="property-sessionstarttimestamp"></a> `sessionStartTimestamp?` | `number` | When the session started (`$sesid[2]`), in milliseconds since the Unix epoch. |

### `PostHogCoreOptions`

> **PostHogCoreOptions** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="addtracingheaders"></a> `addTracingHeaders?` | `string`[] | A list of hostnames for which to inject PostHog tracing headers (X-POSTHOG-DISTINCT-ID, X-POSTHOG-SESSION-ID) on outgoing `fetch` requests. Use this to link requests made from your app to session replays and LLM traces in PostHog. When set, the global `fetch` is patched on initialization and the headers are added to requests whose hostname matches one of the entries. Hostnames match exactly, so pass hostnames only, without a protocol or path. Requires the SDK to wire up `patchFetchForTracingHeaders` against this option (currently supported in posthog-react-native). |
| <a id="before_send"></a> `before_send?` | `BeforeSendFn` \| `BeforeSendFn`[] | Allows modification or dropping of events before they're sent to PostHog. If an array is provided, the functions are run in order. If a function returns null, the event will be dropped. |
| <a id="bootstrap"></a> `bootstrap?` | `object` | Option to bootstrap the library with given distinctId and feature flags |
| `bootstrap.distinctId?` | `string` | - |
| `bootstrap.featureFlagPayloads?` | `Record`\<`string`, `JsonType`\> | - |
| `bootstrap.featureFlags?` | `Record`\<`string`, `FeatureFlagValue`\> | - |
| `bootstrap.isIdentifiedId?` | `boolean` | - |
| <a id="defaultoptin"></a> `defaultOptIn?` | `boolean` | If set to false the SDK will not track until the `optIn` function is called. **Default** `true` |
| <a id="disable_capture_url_hashes"></a> `disable_capture_url_hashes?` | `boolean` | Whether to strip URL fragments (`#...`) from automatically captured URL fields. Disabled by default for backwards compatibility. Set to `true` to strip hashes from: - `$current_url` on automatically captured browser events, including `$pageview` - `$initial_current_url` - `$session_entry_url` - `$elements[*].attr__href` and `$external_click_url` for autocapture and dead-click autocapture - Next.js Pages Router `$pageview` `$current_url` - web vitals `$current_url` - logs `url.full` - conversations `current_url` and `request_url` - session replay rrweb meta/custom-event `href` URLs - heatmap data URLs If your SPA relies on hash-based routes for analytics, enabling this is a breaking behavior change. If you want to capture hashes selectively, leave this as `false` and use `before_send` to remove sensitive hash values before events are sent. **Default** `false` |
| <a id="disablecompression"></a> `disableCompression?` | `boolean` | Whether to disable GZIP compression **Default** `false` |
| <a id="disabled"></a> `disabled?` | `boolean` | If set to true the SDK is essentially disabled (useful for local environments where you don't want to track anything) **Default** `false` |
| <a id="disablegeoip-1"></a> `disableGeoip?` | `boolean` | Whether to disable GeoIP lookups **Default** `false` |
| <a id="disableremoteconfig"></a> ~~`disableRemoteConfig?`~~ | `boolean` | Whether to load remote config when initialized or not **Deprecated** Remote config is now always loaded and this option is a no-op. It will be removed in a future version. **Default** `false` |
| <a id="disableremotefeatureflags"></a> `disableRemoteFeatureFlags?` | `boolean` | Advanced: whether to disable fetching and evaluating feature flags from PostHog entirely. When set to true, `reloadFeatureFlags()` and the reloads triggered by `identify()`, `group()`, `setPersonPropertiesForFlags()` and `reset()` become no-ops, and any request to the flags endpoint that still goes out (e.g. to fetch remote config or surveys) carries `disable_flags: true` so the server skips flag evaluation. Flag values must be supplied via the `bootstrap` option or `updateFlags()` instead; `getFeatureFlag()` and related methods keep working against those values. Until `updateFlags()` runs, reads return their not-loaded defaults, so use `bootstrap` for any flags needed at startup. Equivalent to the web SDK's `advanced_disable_feature_flags`. Note: surveys gated on feature flags will not evaluate unless the survey targeting flags are also provided via `updateFlags()`. This option cannot be toggled at runtime. `posthog-node` inherits this option but does not implement it (no-op). **Default** `false` |
| <a id="disablesurveys-2"></a> `disableSurveys?` | `boolean` | Whether to load surveys when initialized or not Requires the `PostHogSurveyProvider` to be used **Default** `false` |
| <a id="evaluationcontexts-1"></a> `evaluationContexts?` | readonly `string`[] | Evaluation contexts for feature flags. When set, only feature flags that have at least one matching evaluation tag will be evaluated for this SDK instance. Feature flags with no evaluation tags will always be evaluated. Examples: ['production', 'web', 'mobile'] **Default** `undefined` |
| <a id="evaluationenvironments"></a> ~~`evaluationEnvironments?`~~ | readonly `string`[] | Evaluation environments for feature flags. **Deprecated** Use evaluationContexts instead. This property will be removed in a future version. |
| <a id="featureflagsrequestmaxretries"></a> `featureFlagsRequestMaxRetries?` | `number` | How many times feature flag requests retry after a transient network error. Set to 0 to disable feature flag request retries. **Default** `1` |
| <a id="featureflagsrequesttimeoutms"></a> `featureFlagsRequestTimeoutMs?` | `number` | Timeout in milliseconds for feature flag calls **Default** `10000 for stateful clients, 3000 for stateless` |
| <a id="fetchretrycount"></a> `fetchRetryCount?` | `number` | How many times we will retry HTTP requests **Default** `3` |
| <a id="fetchretrydelay"></a> `fetchRetryDelay?` | `number` | The delay between HTTP request retries in milliseconds **Default** `3000` |
| <a id="flushat-2"></a> `flushAt?` | `number` | The number of events to queue before sending to PostHog (flushing) **Default** `20` |
| <a id="flushinterval"></a> `flushInterval?` | `number` | The interval in milliseconds between periodic flushes **Default** `10000` |
| <a id="historicalmigration"></a> `historicalMigration?` | `boolean` | Special flag to indicate ingested data is for a historical migration **Default** `false` |
| <a id="host-4"></a> `host?` | `string` | PostHog API host, usually 'https://us.i.posthog.com' or 'https://eu.i.posthog.com' **Default** `'https://us.i.posthog.com'` |
| <a id="maxbatchsize"></a> `maxBatchSize?` | `number` | The maximum number of queued messages to be flushed as part of a single batch (must be higher than `flushAt`) **Default** `100` |
| <a id="maxqueuesize"></a> `maxQueueSize?` | `number` | The maximum number of cached messages either in memory or on the local storage (must be higher than `flushAt`) When the queue is full, the SDK drops the oldest event first. **Default** `1000` |
| <a id="personprofiles"></a> `personProfiles?` | `"always"` \| `"identified_only"` \| `"never"` | Determines when to create Person Profiles for users. - 'always': Always create a person profile for every user (anonymous and identified). - 'identified_only': Only create a person profile once identify(), alias(), group(), groupIdentify(), setPersonProperties(), unsetPersonProperties() or createPersonProfile() is called. Events captured before that are anonymous events without person profiles. Any of these calls also enables person processing for an anonymous user. This is stored and stays on until reset(), so the call and every later event from that user are processed and billed as identified events, even if they never sign in. This is intentional, so person properties are never lost. To keep anonymous users personless, pass person properties to identify() instead of calling setPersonProperties() before it. To target feature flags without creating a profile, use setPersonPropertiesForFlags(). - 'never': Never create person profiles. The methods listed for 'identified_only' will be no-ops. `posthog-node` inherits this option but does not implement it (no-op). Control person processing per event there with `options: { process_person_profile: false }` on the call, in `withContext()`, or via `registerOptions()`. **Default** `'identified_only'` **Examples** `// Only create profiles when users are identified (recommended for most apps) const posthog = new PostHog('<api_key>', { personProfiles: 'identified_only', }) // Later when user logs in: posthog.identify('user-123', { email: 'user@example.com' })` `// Always create profiles (for apps where you want to track all users) const posthog = new PostHog('<api_key>', { personProfiles: 'always', })` `// Never create profiles (anonymous analytics only) const posthog = new PostHog('<api_key>', { personProfiles: 'never', })` |
| <a id="preloadfeatureflags-2"></a> `preloadFeatureFlags?` | `boolean` | Whether to load feature flags when initialized or not **Default** `true` |
| <a id="remoteconfigrequesttimeoutms"></a> `remoteConfigRequestTimeoutMs?` | `number` | Timeout in milliseconds for remote config calls **Default** `3000` |
| <a id="requesttimeout"></a> `requestTimeout?` | `number` | Timeout in milliseconds for any calls **Default** `10000` |
| <a id="sendfeatureflagevent"></a> `sendFeatureFlagEvent?` | `boolean` | Whether to track that `getFeatureFlag` was called (used by Experiments) In posthog-node this is also the default for reads from an `evaluateFlags()` snapshot (`isEnabled()` / `getFlag()`). Pass `sendFeatureFlagEvents` to one of those reads, or to a single-flag getter, to override it for that call. **Default** `true` |
| <a id="sessionexpirationtimeseconds"></a> `sessionExpirationTimeSeconds?` | `number` | For Session Analysis how long before we expire a session in seconds **Default** `1800` |

### `PostHogEventProperties`

> **PostHogEventProperties** = `object`

#### Index Signature

\[`key`: `string`\]: `JsonType`

### `PostHogFeatureFlag`

> **PostHogFeatureFlag** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="active"></a> `active` | `boolean` | - |
| <a id="bucketing_identifier"></a> `bucketing_identifier?` | `FeatureFlagBucketingIdentifier` | - |
| <a id="deleted"></a> `deleted` | `boolean` | - |
| <a id="ensure_experience_continuity"></a> `ensure_experience_continuity` | `boolean` | - |
| <a id="evaluation_contexts"></a> `evaluation_contexts?` | `string`[] | Evaluation context tags set on the flag. The local evaluation poller keeps a flag only when this list is empty or shares at least one entry with the SDK's `evaluationContexts`. Absent when the server does not report it. |
| <a id="evaluation_runtime"></a> `evaluation_runtime?` | `FeatureFlagEvaluationRuntime` \| `null` | Where the flag is meant to be evaluated. Absent or null on a flag that does not set a runtime, and on servers older than the field; both mean `all`, the default PostHog applies. |
| <a id="evaluation_tags"></a> `evaluation_tags?` | `string`[] | Legacy name for `evaluation_contexts`. Servers older than the field rename (PostHog, 2026-03-11) expose the same list under this key on `/flags/definitions`. Read as a fallback so local-evaluation context filtering still works against those servers. |
| <a id="experiment_set"></a> `experiment_set` | `number`[] | - |
| <a id="filters"></a> `filters?` | `object` | - |
| `filters.aggregation_group_type_index?` | `number` | - |
| `filters.early_exit?` | `boolean` | - |
| `filters.feature_enrollment?` | `boolean` \| `null` | Early-access feature flag. The person's opt-in, stored in the person property `$feature_enrollment/<flag key>`, decides the flag before holdouts and release conditions. |
| `filters.groups?` | `FeatureFlagCondition`[] | - |
| `filters.holdout?` | \{ `exclusion_percentage`: `number`; `id`: `number`; \} \| `null` | - |
| `filters.multivariate?` | `object` | - |
| `filters.multivariate.variants` | `object`[] | - |
| `filters.payloads?` | `Record`\<`string`, `string`\> | - |
| <a id="has_experiment"></a> `has_experiment?` | `boolean` | Whether the flag is linked to an experiment. Absent when the server does not report it. |
| <a id="id"></a> `id` | `number` | - |
| <a id="key-2"></a> `key` | `string` | - |
| <a id="name-5"></a> `name` | `string` | - |
| <a id="rollout_percentage-1"></a> `rollout_percentage` | `null` \| `number` | - |

### `PostHogFetchBodyBytes`

> **PostHogFetchBodyBytes** = `Uint8Array` & `object`

#### Type Declaration

| Name | Type |
| ------ | ------ |
| `buffer` | `ArrayBuffer` |

### `PostHogFetchOptions`

> **PostHogFetchOptions** = `object`

#### Extended by

- `EmailFetchOptions`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="body"></a> `body?` | `string` \| `Blob` \| `PostHogFetchBodyBytes` |
| <a id="credentials"></a> `credentials?` | `"omit"` |
| <a id="headers"></a> `headers` | `object` |
| <a id="method"></a> `method` | `"GET"` \| `"POST"` \| `"PUT"` \| `"PATCH"` |
| <a id="mode"></a> `mode?` | `"no-cors"` |
| <a id="redirect"></a> `redirect?` | `"follow"` \| `"manual"` \| `"error"` |
| <a id="signal"></a> `signal?` | `AbortSignal` |

### `PostHogFetchResponse`

> **PostHogFetchResponse** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="body-1"></a> `body?` | `ReadableStream`\<`Uint8Array`\> \| `null` |
| <a id="headers-1"></a> `headers?` | `object` |
| `headers.get` | (`name`) => `string` \| `null` |
| <a id="json"></a> `json` | () => `Promise`\<`any`\> |
| <a id="status"></a> `status` | `number` |
| <a id="text-1"></a> `text` | () => `Promise`\<`string`\> |

### `PostHogFlagsResponse`

> **PostHogFlagsResponse** = `Omit`\<`PostHogRemoteConfig`, `"hasFeatureFlags"`\> & `object`

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `errorsWhileComputingFlags` | `boolean` | - |
| `evaluatedAt?` | `number` | - |
| `featureFlagPayloads` | `object` | - |
| `featureFlags` | `object` | - |
| `flags` | `object` | - |
| `minimalFlagCalledEvents?` | `boolean` | Server-controlled gate for minimal `$feature_flag_called` events. `true` only when the project opted in; omitted otherwise. Without this field or a non-empty `minimalFlagCalledEventsKeep`, full events are sent. |
| `minimalFlagCalledEventsKeep?` | `string`[] | Event property keys that minimal `$feature_flag_called` events keep when the event has them. A non-empty list also turns minimal events on. The server sends it in place of `minimalFlagCalledEvents` when the project's test-account filter reads event properties. |
| `quotaLimited?` | `string`[] | - |
| `requestId?` | `string` | - |
| `sessionRecording?` | `boolean` \| \{\[`key`: `string`\]: `JsonType`; \} | - |

### `PostHogForRequests`

> **PostHogForRequests** = `Pick`\<`PostHogBackendClient`, `"withContext"` \| `"withSpan"` \| `"getContext"` \| `"metrics"` \| `"apiKey"` \| `"options"` \| `"_flushMetricsWithinInvocation"`\>

### `PostHogInterceptorOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-captureexceptions"></a> `captureExceptions?` | `boolean` \| `ExceptionCaptureOptions` | Enable exception capture. Pass `true` for defaults or an object to configure. **Default** `false` |
| <a id="property-getdistinctid"></a> `getDistinctId?` | (`request`) => `string` \| `undefined` | Returns the distinct ID for a request, such as the signed-in user's ID from your auth layer. It takes precedence over the `X-POSTHOG-DISTINCT-ID` tracing header and over a distinct ID already set in the PostHog context. Return `undefined` to fall back to those. |

### `PostHogLogsConfig`

Configuration for the logs feature on `new PostHog(key, { logs: ... })`.
All fields are optional; per-SDK defaults apply (mobile vs browser tune
differently for cellular cost vs tab-suspension behavior).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-beforesend"></a> `beforeSend?` | `BeforeSendLogFn` \| `BeforeSendLogFn`[] | Pre-send filter. See BeforeSendLogFn for shape and examples. Configure as a single function or a chain. |
| <a id="property-environment"></a> `environment?` | `string` | Deployment environment attached as OTLP `deployment.environment` (e.g. `'production'`, `'staging'`, `'dev'`). |
| <a id="property-flushintervalms-1"></a> `flushIntervalMs?` | `number` | How often the periodic background flush fires (ms). Records also flush eagerly when the buffer fills, on AppState changes (RN), and on `shutdown()`. Lower values trade battery/bandwidth for fresher data. Default: 10000 (RN) / 3000 (browser). |
| <a id="property-maxbatchrecordsperpost"></a> `maxBatchRecordsPerPost?` | `number` | Max records per outbound POST. Keeps each request under the server's request body cap. On a 413 response, the SDK halves this value, retries the same records, then ramps back up by 1 per healthy send. A 413 on a single-record batch drops the record (it's larger than the server can accept regardless of batch size). Default: 50 (RN) / 100 (browser). |
| <a id="property-maxbuffersize"></a> `maxBufferSize?` | `number` | Number of buffered records that triggers an immediate flush. Records also flush on the periodic interval and on `shutdown()`. The queue can grow past this while an async flush is in flight (e.g. during a synchronous burst); a separate, larger memory backstop evicts the oldest only once the queue exceeds the per-interval rate cap. Default: 100. |
| <a id="property-ratecap"></a> `rateCap?` | `object` | Tumbling-window rate cap. Bounds how many records can be captured within a sliding (technically tumbling) time window. Records exceeding the cap are dropped synchronously at `captureLog()` (they never enter the buffer or consume bandwidth). A single warn line is logged per window when the cap is hit. Defaults are per-SDK; on RN the default is `{ maxLogs: 500, windowMs: 10000 }` (≈50 logs/sec ceiling, tuned for cellular bandwidth). **Examples** **Allow brief bursts up to 1000/min** `logs: { rateCap: { maxLogs: 1000, windowMs: 60000 } }` **Disable the cap entirely (unbounded)** `logs: { rateCap: { maxLogs: undefined } }` |
| `rateCap.maxLogs?` | `number` | Max records accepted per `windowMs` window. `undefined` = unbounded. |
| `rateCap.windowMs?` | `number` | Window length in ms. Tumbling, not sliding — the counter resets the first time a capture fires after the window expires. |
| <a id="property-resourceattributes"></a> `resourceAttributes?` | `Record`\<`string`, `LogAttributeValue`\> | Extra OTLP resource attributes attached to every record. Spread first; SDK-controlled keys (`service.name`, `telemetry.sdk.*`, RN's `os.*`) are layered on top so users cannot accidentally clobber them. Use the dedicated `serviceName` / `environment` / `serviceVersion` fields to override those keys. |
| <a id="property-servicename"></a> `serviceName?` | `string` | Service name attached to every record as the OTLP `service.name` resource attribute. Used by the Logs UI for filtering / grouping. Defaults to `'unknown_service'` when unset. |
| <a id="property-serviceversion"></a> `serviceVersion?` | `string` | Service version attached as OTLP `service.version`. Useful for correlating regressions to specific app releases. |

### `PostHogOptions`

> **PostHogOptions** = `Omit`\<`PostHogCoreOptions`, `"before_send"` \| `"disable_capture_url_hashes"` \| `"disableGeoip"` \| `"flushInterval"` \| `"maxQueueSize"` \| `"fetchRetryCount"` \| `"fetchRetryDelay"` \| `"disableCompression"` \| `"requestTimeout"`\> & `object` & `ExceptionRateLimiterConfig`

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `__preview_capture_bot_pageviews?` | `boolean` | **Deprecated** Use `__previewCaptureBotPageviews` instead. This property will be removed in the next major version. |
| `__previewCaptureBotPageviews?` | `boolean` | PREVIEW - MAY CHANGE WITHOUT WARNING - DO NOT USE IN PRODUCTION Enables collection of bot traffic as $bot_pageview events instead of dropping them. When enabled, events with a $raw_user_agent property that matches the bot detection list will have their $pageview event renamed to $bot_pageview. To use this feature, pass the user agent in event properties: `client.capture({ distinctId: 'user_123', event: '$pageview', properties: { $raw_user_agent: req.headers['user-agent'] } })` |
| `aiTraceSampleRate?` | `number` | Keeps this fraction (0 to 1) of AI traces and drops the rest, deciding per `$ai_trace_id` so every event in a trace is kept or dropped together. Applies to events whose name starts with `$ai_` and that carry a non-blank string `$ai_trace_id`, including one from `withContext()` or `register()`, on every capture method and the `@posthog/ai` integrations. Other events (including `$exception` events from `@posthog/ai`) and AI events without a string trace id are always sent. The `@posthog/ai` OpenTelemetry span processor and exporter are not sampled. Sampling runs before feature flag evaluation and `beforeSend`, so a dropped event makes no `/flags` request and the hook never sees it. `captureAi()` still returns the event's uuid, and `prepareEventMessage()` rejects with `null`. Kept events get `$ai_trace_sample_rate` set to this rate; a rate of 1 turns sampling off and adds no property. PostHog does not yet scale counts or costs by it. When unset, `POSTHOG_AI_TRACE_SAMPLE_RATE` is read. A value that is not a number from 0 to 1 logs one warning and turns sampling off. **Default** `undefined (no sampling)` |
| `appHost?` | `string` | Your PostHog app host, such as `https://posthog.example.com`. `emails.send` sends there, and `workloadIdentity` exchanges its tokens there unless it sets `exchangeHost`. Needed only when `host` is not PostHog Cloud, for example a reverse proxy, which must not receive the secret key. On PostHog Cloud, the client derives `https://us.posthog.com` or `https://eu.posthog.com` from `host`. When `host` is not PostHog Cloud and `appHost` is not set, every `posthog.emails` call fails with `missing_app_host` and sends nothing. A self-hosted PostHog needs a version from 2026-11-18 or later, and an older one answers email calls with a 404. With `enableLocalEvaluation` on, the client polls flag definitions from `host` with `secretKey`, and `getRemoteConfigPayload()` always sends `secretKey` to `host`. When `host` is a proxy that must not see the key, set `enableLocalEvaluation: false` and don't call `getRemoteConfigPayload()` on this client. |
| `before_send?` | `BeforeSendFn` \| `BeforeSendFn`[] | **Deprecated** Use `beforeSend` instead. This property will be removed in the next major version. |
| `beforeSend?` | `BeforeSendFn` \| `BeforeSendFn`[] | Allows modification or dropping of events before they're sent to PostHog. If an array is provided, the functions are run in order. If a function returns null, the event will be dropped. **Remarks** The hook gets a copy of the finished event: the event's own values, then the values filled from context, `register()` and `registerOptions()`, then the values the SDK adds (such as `$is_server`, `$geoip_disable`, feature flag properties and `options.process_person_profile`). It has the final say: it can change or remove any of them, and nothing is added after it. Set `$geoip_disable` in `properties` to change GeoIP; the `disableGeoip` and `groups` fields are already applied to the properties it sees. On `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` and `$set_once` events it sees `options.process_person_profile` and no `$process_person_profile` property. Those events get their default from the event name the call used, so a hook that renames an event to one of them must set `options.process_person_profile` itself. |
| `captureAiCompression?` | `"none"` \| `"gzip"` \| `"deflate"` \| `"zstd"` | How `captureAi` requests compress their body, with the same values as `captureCompression`. It does not read `captureCompression` or `disableCompression`. **Default** `'gzip'` |
| `captureAiMaxEventBytes?` | `number` | The largest `captureAi` event to send whole, in bytes of its serialized `properties`. A larger event is sent without `$ai_input`, `$ai_output`, `$ai_output_choices`, `$ai_input_state`, `$ai_output_state` and `$ai_tools`, with `$ai_content_removal_reason: 'event_too_large'` and `$ai_event_bytes_before_removal` set. PostHog tells the SDK your project's cap, and the SDK uses the lower of the two. A value above 48000000 uses 48000000, and a value below 1 uses the default. **Default** `your project's cap, 12000000 until PostHog names it` |
| `captureAiMaxQueueSize?` | `number` | The maximum number of `captureAi` events held in memory waiting to be sent. When the queue is full, the oldest AI event is dropped and reported through the `'error'` event. **Default** `1000` |
| `captureAiRequestTimeoutMs?` | `number` | Timeout in milliseconds for each `captureAi` request. Analytics capture requests use `requestTimeout`. **Default** `30000` |
| `captureCompression?` | `"none"` \| `"gzip"` \| `"deflate"` \| `"zstd"` | How analytics capture requests compress their body. `'deflate'` is zlib-wrapped. `'zstd'` needs Node 22.15 or later and falls back to `'gzip'` elsewhere, including the edge build. When not set, `disableCompression: true` means `'none'`. **Default** `'gzip'` |
| `captureMaxRetries?` | `number` | How many times a capture request is retried after its first attempt, on both capture lanes. Waits start at 100 ms and double each retry, with jitter, up to 30 seconds; a `Retry-After` header can raise a wait. Only HTTP 404, 408, 429, 500, 502, 503 and 504 and network errors are retried. When not set, `fetchRetryCount` is used. **Default** `3` |
| `captureTracingHeaders?` | `boolean` | Whether the Express, NestJS, Hono, and `instrumentRequest` integrations read the `X-POSTHOG-DISTINCT-ID` and `X-POSTHOG-SESSION-ID` request headers into the request context. A distinct id or session id you pass explicitly always wins over these headers, and they are never used for authentication. Turning it off does not turn off `readPostHogCookie`. To stop all request linking, set `captureTracingHeaders: false` and leave `readPostHogCookie` off (its default). **Default** `true` |
| `custom_blocked_useragents?` | `string`[] | **Deprecated** Use `customBlockedUserAgents` instead. This property will be removed in the next major version. |
| `customBlockedUserAgents?` | `string`[] | Additional user agent strings to block from being tracked. These are combined with the default list of blocked user agents. **Default** `[]` |
| `disable_capture_url_hashes?` | `boolean` | **Deprecated** Use `disableCaptureUrlHashes` instead. This property will be removed in the next major version. |
| `disableCaptureUrlHashes?` | `boolean` | Whether to strip URL fragments (`#...`) from automatically captured request URLs. **Default** `false` |
| `disableCompression?` | `boolean` | Whether to disable GZIP compression. Analytics capture requests use `captureCompression` when it is set, and `captureAi` requests use `captureAiCompression`. **Default** `false` |
| `disableGeoip?` | `boolean` | Whether to disable GeoIP lookups for events and feature flag requests. When `true`, every event gets `$geoip_disable: true` unless the event, its context, or `register()` sets `$geoip_disable`. Pass `disableGeoip: false` (here or per call) and set `$ip` in event `properties` to geolocate from a client IP. Setting `$ip` alone still skips GeoIP while `disableGeoip` is `true`. **Default** `true` |
| `emailRequestMaxRetries?` | `number` | Number of retries for a `posthog.emails` call after a network error, a rate limit, or an unavailable service. Every retry of a send or a batch carries the same idempotency keys. Set to 0 when a job runner already retries the send. A call's own `maxRetries` overrides it. **Default** `2` |
| `emailRequestTimeoutMs?` | `number` | Timeout in milliseconds for each `posthog.emails` request: a send, a status read, a preferences change, or one attachment upload. Raise it when large files upload slowly. Rendering a `react` element has the same limit. `shutdown()` doesn't wait past its own timeout for a request still in flight, so keep this below the shutdown timeout, 30 seconds by default. **Default** `15000` |
| `enableExceptionAutocapture?` | `boolean` | Attach process `uncaughtException` and `unhandledRejection` listeners to capture unhandled errors automatically. **Default** `false` |
| `enableFullAiCapture?` | `boolean` | Capture full AI content: PostHog AI wrapper events route through the dedicated AI capture endpoint, skip string truncation, and pass media (base64 / data URIs) through unredacted. Privacy mode always wins. When this client is passed as `client` to `@posthog/ai`'s `PostHogSpanProcessor` for the same project, it also keeps base64 media in the OpenTelemetry spans that processor exports. Defaults to false. |
| `enableLocalEvaluation?` | `boolean` | Whether to poll feature flag definitions for local evaluation when `secretKey`, `personalApiKey`, `workloadIdentity`, or `flagDefinitionCacheProvider` is set. Set to `false` when `secretKey` is only for `getRemoteConfigPayload()` or `emails`. **Default** `true` |
| `evaluationContexts?` | readonly `string`[] | Evaluation contexts for feature flags. When set, only feature flags that have at least one matching evaluation tag will be evaluated for this SDK instance. Feature flags with no evaluation tags will always be evaluated. Examples: ['production', 'backend', 'api'] **Default** `undefined` |
| `evaluationEnvironments?` | readonly `string`[] | Evaluation environments for feature flags. **Deprecated** Use evaluationContexts instead. This property will be removed in a future version. |
| `featureFlagsLogWarnings?` | `boolean` | Controls whether `FeatureFlagEvaluations` filter helpers (`onlyAccessed()` and `only()`) log warnings when their input is unexpected — for example, calling `onlyAccessed()` before accessing any flags, or passing unknown keys to `only()`. **Default** `true` |
| `featureFlagsPollingInterval?` | `number` \| `null` | The interval in milliseconds between polls for refreshing feature flag definitions. Defaults to 30 seconds. The minimum is 5000 ms (5 seconds); a lower value, including a negative one, is raised to it with a warning. The maximum is 2147483647 ms (about 24.8 days), the longest delay setTimeout supports; a higher value is lowered to it with a warning. Set to 0 or null to disable automatic polling. Definitions are still loaded on initialization; call reloadFeatureFlags() to refresh them manually. Until refreshed, local evaluation uses the last loaded definitions. When polling is disabled, the client logs a warning at startup. If the initial load fails, flag reads retry it no more than once every 5 seconds, doubling up to 60 seconds, until a load succeeds. |
| `fetch()?` | (`url`, `options`) => `Promise`\<`PostHogFetchResponse`\> | Custom HTTP transport replacing global `fetch`. Capture requests pass `redirect: 'manual'` and follow up to 5 same-origin `307` or `308` redirects, and a custom `fetch` that follows redirects itself still works. |
| `fetchRetryCount?` | `number` | How many times HTTP requests are retried. Capture requests use `captureMaxRetries` when it is set. **Default** `3` |
| `fetchRetryDelay?` | `number` | The delay between HTTP request retries in milliseconds. Capture requests do not use it: see `captureMaxRetries` for their retry waits. **Default** `3000` |
| `flagDefinitionCacheProvider?` | `FlagDefinitionCacheProvider`\<`FlagDefinitionCacheInput`\> | Optional cache provider for feature flag definitions. Allows custom caching strategies (Redis, database, etc.) for flag definitions in multi-worker environments. If not provided, defaults to in-memory cache. Without a secretKey, personalApiKey or workloadIdentity, this instance only reads cached definitions on each refresh; it does not call shouldFetchFlagDefinitions or publish definitions. With a credential, it uses the provider's fetch decision to coordinate fetching fresh definitions from PostHog and publishing them to the cache. This enables distributed coordination where only one worker fetches flags while others use cached data, reducing API calls and improving performance. **Example** `import type { FlagDefinitionCacheProvider } from 'posthog-node' class RedisCacheProvider implements FlagDefinitionCacheProvider { // ... implementation } const client = new PostHog('api-key', { flagDefinitionCacheProvider: new RedisCacheProvider(redis) })` |
| `flushInterval?` | `number` | The interval in milliseconds between periodic flushes **Default** `5000` |
| `isServer?` | `boolean` | Whether to attach the `$is_server: true` property to every captured event. **Remarks** Defaults to `true` because this SDK is intended for server-side use, where the property lets PostHog distinguish server events from browser and react-native events. Set this to `false` when running the SDK as a client/CLI so the event is attributed to the device OS normally instead of being marked as a server event. When `false`, the `$is_server` property is omitted entirely. A `$is_server` value set on the event, in context or with `register()` wins over this setting. **Default** `true` **Example** `// CLI usage: don't mark events as server-side new PostHog('key', { isServer: false })` |
| `logs?` | `PostHogLogsConfig` | Configuration for the `posthog.logger` / `posthog.captureLog` logs API. Logs are sent to PostHog Logs as OTLP records, with no OpenTelemetry packages needed. Each record carries the active span's `trace_id` / `span_id` and, inside `withContext`, the `distinctId` and `sessionId`, so logs join back to traces, persons and replays. `serviceName` defaults to the `traces` / `metrics` `serviceName`. **Example** `const client = new PostHog('phc_...', { logs: { serviceName: 'checkout-api' } }) client.logger.info('order placed', { order_id: 'ord_1' })` |
| `maxCacheSize?` | `number` | Maximum number of distinct ids held in the cache that deduplicates $feature_flag_called calls per user. When the cache is full the least recently used distinct ids are evicted. Defaults to 50000. |
| `maxQueueSize?` | `number` | The maximum number of analytics events held in memory waiting to be sent (must be higher than `flushAt`). When the queue is full, the oldest event is dropped and reported through the `'error'` event. `captureAi` events have their own queue, sized by `captureAiMaxQueueSize`, and do not count toward this limit. **Default** `10000` |
| `metrics?` | `MetricsConfig` | Configuration for the `posthog.metrics` API (count, gauge, histogram). Set `serviceName` so series can be filtered per service in the Metrics UI. **Example** `const client = new PostHog('phc_...', { metrics: { serviceName: 'billing-worker' } }) client.metrics.count('invoices.processed')` |
| `migratedFrom?` | `string` | The provider your email moved from, such as `'resend'`. Sent with every `posthog.emails` request. |
| `persistence?` | `"memory"` | Storage backend for client opt-out state and super properties. Node holds state in memory only, so it resets on restart. |
| `personalApiKey?` | `string` | **Deprecated** Use `secretKey` instead. |
| `privacyMode?` | `boolean` | Redact prompts, outputs and error details from every event that the PostHog AI integrations (`@posthog/ai`) capture with this client. Per-call privacy settings can only add redaction. Defaults to false. |
| `reactEmailRenderer?` | `EmailReactRenderer` | Renders the `react` element of an `emails.send`. Set it when you bundle your app, such as for Cloudflare Workers, Convex, or Vercel Edge: posthog-node doesn't bundle `@react-email/render`, so apps that never send `react` don't carry it. Without it, posthog-node loads `@react-email/render` from `node_modules` when a send has `react`. Needs posthog-node 6.2.0 or later. **Example** `const client = new PostHog('phc_...', { reactEmailRenderer: await import('@react-email/render') })` |
| `readPostHogCookie?` | `boolean` \| \{ `optOutCapturingByDefault?`: `boolean`; `sessionIdleTimeoutSeconds?`: `number`; \} | Lets the Express, NestJS, Hono and `instrumentRequest` integrations read the session ID, and the distinct ID of an identified user, from the posthog-js cookie when a request has neither tracing header. `createReactRouterErrorHandler` also reads an anonymous visitor's distinct ID, and sends their exceptions personless. Turn it on only when posthog-js stores opt-out consent in a cookie, or when you do not use opt-out: the server cannot read an opt-out that posthog-js keeps in localStorage (its default). It needs cookie-backed posthog-js persistence (the default `localStorage+cookie`, or `cookie`), the default cookie name (no `persistence_name`), and the default `__ph_opt_in_out_<token>` consent cookie name. Set `sessionIdleTimeoutSeconds` when posthog-js uses a custom `session_idle_timeout_seconds`, and set `optOutCapturingByDefault` when posthog-js uses `opt_out_capturing_by_default`, so a visitor with no consent cookie counts as opted out. A request sent right after `identify()` or `reset()` can still carry the previous identity, because posthog-js saves the cookie with a short delay. When `captureTracingHeaders` is `false`, the tracing headers are ignored and every request falls back to the cookie. To stop all request linking, also leave this option off. **Default** `false` |
| `requestTimeout?` | `number` | Timeout in milliseconds for any calls. `captureAi` requests use `captureAiRequestTimeoutMs`. **Default** `10000` |
| `secretKey?` | `string` | Credential for fetching local feature flag definitions, decrypting remote config and sending email. Accepts either a Personal API Key (`phx_...`) or a Project Secret API Key (`phs_...`). Local evaluation can also use definitions from `flagDefinitionCacheProvider` without this credential. Remote config payload decryption via `getRemoteConfigPayload` still requires it. `emails.send` needs a Project Secret API Key with the `transactional_email:write` scope; set `enableLocalEvaluation: false` when the key is only for email. Prefer this over the deprecated `personalApiKey` option; when both are set, `secretKey` takes precedence. **Example** `const client = new PostHog('phc_...', { secretKey: 'phs_...' })` |
| `strictLocalEvaluation?` | `boolean` | When enabled, all feature flag evaluations will use local evaluation only, never falling back to server-side evaluation. This prevents unexpected server requests and associated costs when using local evaluation. Flags that cannot be evaluated locally (e.g., those with experience continuity) will return `undefined` instead of making a server request. **Default** `false` |
| `superOptions?` | `EventOptions` | Capture options added to every event from the moment the client is created. They go into the same store as `registerOptions()`, so a later `registerOptions()` overrides a key and `unregisterOptions()` removes it. Options set on the event or in context win over them. A `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` or `$set_once` event whose call leaves `process_person_profile` unset gets `true` instead of a value set here, unless its distinct id is generated. **Example** `new PostHog('<ph_project_api_key>', { superOptions: { cookieless_mode: true } })` |
| `superProperties?` | `PostHogEventProperties` | Properties added to every event from the moment the client is created. They go into the same store as `register()`, so a later `register()` overrides a key and `unregister()` removes it. Values set on the event or in context win over them. **Example** `new PostHog('<ph_project_api_key>', { superProperties: { environment: 'production' } })` |
| `traces?` | `TracesConfig` | **`Experimental`** Configuration for distributed tracing (`startSpan` / `withSpan`). Tracing is off until this is set; supplying it is all that's needed to turn it on. Set `serviceName` so spans can be attributed and grouped per service — the product aggregates operations by service and span name. `shutdown()` drains spans that have already ended, within the shutdown timeout; spans still open at that point are discarded. **Example** `const client = new PostHog('phc_...', { traces: { serviceName: 'checkout-api' } }) await client.withSpan('charge', () => stripe.charge(order))` Subject to change in a minor release. |
| `waitUntil()?` | (`promise`) => `void` | **`Experimental`** Provides the API to extend the lifetime of a serverless invocation until background work (like flushing analytics events) completes after the response is sent. Subject to change in a minor release. **Example** `// Vercel import { waitUntil } from '@vercel/functions' new PostHog('key', { waitUntil })` |
| `waitUntilDebounceMs?` | `number` | **`Experimental`** Debounce interval in milliseconds for the `waitUntil`-based flush. After the last event is enqueued, the SDK waits this long before flushing. Subject to change in a minor release. **Default** `50` |
| `waitUntilMaxWaitMs?` | `number` | **`Experimental`** Maximum time in milliseconds to debounce before forcing a flush. Prevents starvation from rapid concurrent captures. Subject to change in a minor release. **Default** `500` |
| `workloadIdentity?` | `WorkloadIdentity` | Loads local evaluation flag definitions with a short-lived PostHog token instead of a stored `secretKey`. The client gets it by exchanging the OIDC token that the platform issues to the workload, such as a Kubernetes service account token. It can't be combined with `secretKey` or `personalApiKey`, so `getRemoteConfigPayload()` and `emails` are unavailable. Event capture and remote flag evaluation keep using the project API key. The constructor throws on an invalid configuration. A failed exchange never stops flag evaluation. |

### `PostHogRemoteConfig`

> **PostHogRemoteConfig** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="captureperformance"></a> `capturePerformance?` | `boolean` \| \{\[`key`: `string`\]: `JsonType`; \} | Capture performance remote config. Either a boolean (false = disabled) or a map with configuration. When a map, `network_timing` (boolean) controls whether network timing capture is enabled remotely. |
| <a id="errortracking"></a> `errorTracking?` | `boolean` \| \{\[`key`: `string`\]: `JsonType`; \} | Error tracking remote config. Either a boolean (false = disabled) or a map with configuration. When a map, `autocaptureExceptions` (boolean) controls whether automatic exception capture is enabled remotely. |
| <a id="hasfeatureflags"></a> `hasFeatureFlags?` | `boolean` | Indicates if the team has any flags enabled (if not we don't need to load them) |
| <a id="logs"></a> `logs?` | `boolean` \| \{\[`key`: `string`\]: `JsonType`; \} | Logs feature remote config. When a map, `captureConsoleLogs` (boolean) is the local opt-in flag for `console.*` autocapture (read by the JS SDK's `PostHogLogs` extension to decide whether to load the autocapture bundle). |
| <a id="sessionrecording"></a> `sessionRecording?` | `boolean` \| \{\[`key`: `string`\]: `JsonType`; \} | - |
| <a id="supportedcompression"></a> `supportedCompression?` | `Compression`[] | Supported compression algorithms |
| <a id="surveys"></a> `surveys?` | `boolean` \| `Survey`[] | Whether surveys are enabled |

### `PreparedEventMessage`

> **PreparedEventMessage** = `object`

An event as `prepareEventMessage()` builds it: the shape of `EventMessage`, with the distinct id
resolved and the properties and options filled from every layer, after `beforeSend`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="disablegeoip-4"></a> `disableGeoip?` | `boolean` | Per-call `disableGeoip` flag, if provided. |
| <a id="distinctid-4"></a> `distinctId` | `string` | Resolved distinct ID after checking the call, `withContext()`, and personless fallback. |
| <a id="event-1"></a> `event` | `string` | Final event name after SDK normalization (such as `$bot_pageview` preview renames). |
| <a id="options-5"></a> `options?` | `EventOptions` | The event's options, sent to capture unchanged. |
| <a id="properties-5"></a> `properties` | `PostHogEventProperties` | Merged event properties after context, `register()`, SDK defaults, and `beforeSend`. |
| <a id="timestamp-1"></a> `timestamp?` | `Date` | Explicit event timestamp, if provided or set by `beforeSend`. |
| <a id="uuid-2"></a> `uuid?` | `string` | Canonical event UUID. |

### `Properties`

> **Properties** = `Record`\<`string`, `Property`\>

### `Property`

> **Property** = `any`

Common types shared across PostHog SDKs

### `PropertyFilters`

> **PropertyFilters** = `Record`\<`string`, \{ `operator`: `PropertyOperator`; `values`: `string`[]; \}\>

### `PropertyGroup`

> **PropertyGroup** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="type-1"></a> `type` | `"AND"` \| `"OR"` |
| <a id="values"></a> `values` | `PropertyGroup`[] \| `FlagProperty`[] |

### `PropertyMatchType`

> **PropertyMatchType** = `SurveyMatchType`

### `PropertyOperator`

> **PropertyOperator** = `PropertyMatchType` \| `"gt"` \| `"lt"`

### `RatingSurveyQuestion`

> **RatingSurveyQuestion** = `SurveyQuestionBase` & `object`

#### Type Declaration

| Name | Type |
| ------ | ------ |
| `display` | `SurveyRatingDisplay` |
| `lowerBoundLabel` | `string` |
| `scale` | `2` \| `3` \| `5` \| `7` \| `10` |
| `skipSubmitButton?` | `boolean` |
| `type` | *typeof* `SurveyQuestionType.Rating` |
| `upperBoundLabel` | `string` |

### `ReactRouterErrorArgs`

The part of React Router's `handleError` arguments the handler reads, so `react-router` is not a dependency.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-request"></a> `request` | `Request` |

### `ReactRouterErrorHandlerOptions`

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-a"></a> `A` *extends* `ReactRouterErrorArgs` | `ReactRouterErrorArgs` |

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-handleerror"></a> `handleError?` | (`error`, `args`) => `void` | Your own `handleError`, called for every error after the capture decision, captured or not. Exporting `handleError` replaces React Router's own logging; without this option the handler logs the way React Router does (`console.error`, skipping aborted requests). |
| <a id="property-shouldcapture"></a> `shouldCapture?` | (`error`, `args`) => `boolean` | Return `false` to skip capturing an error the handler would otherwise capture. It receives the error to capture: for a `data(error, init)` a middleware threw, the `error` inside. |

### `Request`

> **Request** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="headers-2"></a> `headers` | `Record`\<`string`, `string` \| `string`[] \| `undefined`\> |
| <a id="method-1"></a> `method?` | `string` |
| <a id="originalurl"></a> `originalUrl?` | `string` |
| <a id="path"></a> `path?` | `string` |
| <a id="socket"></a> `socket?` | `object` |
| `socket.remoteAddress?` | `string` |
| <a id="url-1"></a> `url?` | `string` |

### `Response`

> **Response** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="destroyed"></a> `destroyed` | `boolean` |
| <a id="headerssent"></a> `headersSent` | `boolean` |
| <a id="statuscode-1"></a> `statusCode` | `number` |

#### Methods

##### once()

> **once**(`event`, `listener`): `unknown`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `"finish"` \| `"close"` |
| `listener` | () => `void` |

###### Returns

`unknown`

##### removeListener()

> **removeListener**(`event`, `listener`): `unknown`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `"finish"` \| `"close"` |
| `listener` | () => `void` |

###### Returns

`unknown`

### `ResponseBasedBranching`

> **ResponseBasedBranching** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="responsevalues"></a> `responseValues` | `Record`\<`string`, `any`\> |
| <a id="type-3"></a> `type` | *typeof* `SurveyQuestionBranchingType.ResponseBased` |

### `SendFeatureFlagsOptions`

> **SendFeatureFlagsOptions** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="flagkeys"></a> `flagKeys?` | `string`[] | Restrict evaluation to these flag keys. |
| <a id="groupproperties-1"></a> `groupProperties?` | `Record`\<`string`, `Properties`\> | Group properties keyed by group type for evaluating group-targeted flags. |
| <a id="grouppropertykeysknownabsent-1"></a> `groupPropertyKeysKnownAbsent?` | `Record`\<`string`, `string`[]\> | Group property keys you know each group doesn't have, by group type name. A key applies only to its own group type. Otherwise follows `personPropertyKeysKnownAbsent`, with the 1000-key limit applying to each group type's list. |
| <a id="onlyevaluatelocally-1"></a> `onlyEvaluateLocally?` | `boolean` | Skip remote `/flags` fallback and evaluate only against locally loaded flag definitions. |
| <a id="personproperties-1"></a> `personProperties?` | `Properties` | Person properties used during flag evaluation instead of stored server properties. |
| <a id="personpropertykeysknownabsent-1"></a> `personPropertyKeysKnownAbsent?` | `string`[] | Person property keys you know this person doesn't have. Local evaluation treats a listed key as absent even when `personProperties` has a value for it, so `is_not_set` and the negated operators match and every other supported operator doesn't, without a `/flags` request. A filter with an operator the SDK can't evaluate locally, or with an operator that needs a value but has none, still falls back to `/flags`. The list is sent to `/flags` when evaluation falls back to it. At most 1000 keys, counting duplicates; with a longer list no flags are evaluated and the event is sent without flag properties. |

### `SentryIntegrationOptions`

> **SentryIntegrationOptions** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="organization"></a> `organization?` | `string` |
| <a id="prefix"></a> `prefix?` | `string` |
| <a id="projectid"></a> `projectId?` | `number` |
| <a id="sendexceptionstoposthog"></a> `sendExceptionsToPostHog?` | `boolean` |
| <a id="severityallowlist"></a> `severityAllowList?` | `SeverityLevel`[] \| `"*"` |

### `SetPersonPropertiesMessage`

> **SetPersonPropertiesMessage** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="distinctid-5"></a> `distinctId` | `string` | User distinct ID. Falls back to `withContext()` when missing or blank. |
| <a id="options-6"></a> `options?` | `EventOptions` | Processing options sent with this event to capture v1. |
| <a id="properties-6"></a> `properties?` | `Record`\<`string` \| `number`, `any`\> | Person properties to overwrite (`$set`). |
| <a id="propertiesonce"></a> `propertiesOnce?` | `Record`\<`string` \| `number`, `any`\> | Person properties to write only when unset (`$set_once`). |

### `SeverityLevel`

> **SeverityLevel** = *typeof* `severityLevels`\[`number`\]

### `Span`

**`Experimental`**

A handle to a span in progress.

Every method is safe to call at any time, including after `end()` and on
no-op handles, so calling code never has to branch on whether tracing is on.

 Subject to change in a minor release.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-spanid"></a> `spanId` | `readonly` | `string` \| `null` | **`Experimental`** This span's 16-hex-char span id. `null` when `traceparent()` is `null`. |
| <a id="property-traceid"></a> `traceId` | `readonly` | `string` \| `null` | **`Experimental`** This span's 32-hex-char trace id, for correlating logs from other loggers (pino, winston) with the trace. `null` when there is no id to report: the same cases where `traceparent()` returns `null`. |

#### Methods

##### addEvent()

> **addEvent**(`name`, `attributes?`, `timestamp?`): `this`

**`Experimental`**

Record a timestamped event within the span, e.g. a cache miss or a retry.
Defaults to the current time.

One event carries at most 128 attributes; further keys are dropped and
counted on the exported event. Use `maxEventsPerSpan` to bound how many
events a span carries.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `attributes?` | `SpanAttributes` |
| `timestamp?` | `SpanTimeInput` |

###### Returns

`this`

##### end()

> **end**(`endTime?`): `void`

**`Experimental`**

End the span and queue it for export. Idempotent — later calls no-op.

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `endTime?` | `SpanTimeInput` | Override the recorded end. Invalid values fall back to the derived end time; an end before the start is corrected to the start. |

###### Returns

`void`

##### recordException()

> **recordException**(`error`): `this`

**`Experimental`**

Record an exception on the span: sets status `error` and attaches an
`exception` event carrying `exception.type`, `exception.message` and,
where the thrown value has one, `exception.stacktrace`. The stack is
truncated to `maxAttributeValueLength` like any other attribute value,
and `beforeSpanSend` sees it before it is exported. Does not end the span.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `error` | `unknown` |

###### Returns

`this`

##### setAttribute()

> **setAttribute**(`key`, `value`): `this`

**`Experimental`**

Set a single attribute. Ignored after `end()`.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `value` | `SpanAttributeValue` |

###### Returns

`this`

##### setAttributes()

> **setAttributes**(`attributes`): `this`

**`Experimental`**

Merge several attributes at once. Ignored after `end()`.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `attributes` | `SpanAttributes` |

###### Returns

`this`

##### setStatus()

> **setStatus**(`status`, `message?`): `this`

**`Experimental`**

Set the span's outcome. Last write wins.

When a `withSpan` callback throws, the SDK sets `error` automatically —
unless the callback already set `ok`, which is treated as final.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `status` | `SpanStatusCode` |
| `message?` | `string` |

###### Returns

`this`

##### traceparent()

> **traceparent**(): `string` \| `null`

**`Experimental`**

This span's W3C `traceparent` header value (`00-<traceId>-<spanId>-<flags>`),
for propagating the trace to another service. A span continuing a remote
trace propagates the flags byte it was handed, so a downstream sampler
sees the decision the head sampler made; a trace started here is sampled.

When tracing is off, a span started with a `parent` header echoes that
header back — version and sampled flag included — so a service that
records nothing still keeps a distributed trace whole. With no `parent`
there is no context to carry and this returns `null`, so an id this SDK
never recorded cannot propagate.

###### Returns

`string` \| `null`

##### tracestate()

> **tracestate**(): `string` \| `null`

**`Experimental`**

This span's W3C `tracestate` value, or `null` when it has none.

###### Returns

`string` \| `null`

##### updateName()

> **updateName**(`name`): `this`

**`Experimental`**

Replace the span's name. Useful when the low-cardinality name is only
known after work begins — a route template resolving mid-request, say.

Span names should be low-cardinality operation names (`GET /users/:id`),
never interpolated with ids: PostHog aggregates operations by service and
name, so variable values belong in attributes.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

###### Returns

`this`

### `SpanAttributes`

> **SpanAttributes** = `Record`\<`string`, `SpanAttributeValue`\>

### `SpanAttributeValue`

> **SpanAttributeValue** = `string` \| `number` \| `boolean` \| `bigint` \| `SpanAttributeValue`[] \| \{\[`key`: `string`\]: `SpanAttributeValue`; \} \| `null` \| `undefined`

**`Experimental`**

A value that can be attached to a span, span event, or resource.

The ingestion service flattens attribute values to strings for storage, so
primitives are strongly preferred — nested arrays and objects survive only as
serialized strings and cannot be filtered on. `null` and `undefined` drop the key.

 Subject to change in a minor release.

### `SpanKind`

> **SpanKind** = `"internal"` \| `"server"` \| `"client"` \| `"producer"` \| `"consumer"`

**`Experimental`**

What kind of work a span represents. Mirrors the OpenTelemetry span kinds.

#### Default

```ts
'internal'

@experimental Subject to change in a minor release.
```

### `SpanRecord`

**`Experimental`**

A completed span as `beforeSpanSend` sees it: plain values, not the OTLP wire
encoding — `userId: 42` reads as `42`, not `{ intValue: "42" }`.

 Subject to change in a minor release.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-attributes-2"></a> `attributes` | `public` | `SpanAttributes` | **`Experimental`** Editable in place; this is where to redact. |
| <a id="property-endtime"></a> `endTime` | `public` | `number` | **`Experimental`** Millisecond epoch. |
| <a id="property-events"></a> `events` | `public` | `object`[] | **`Experimental`** |
| <a id="property-kind"></a> `kind` | `public` | `SpanKind` | **`Experimental`** |
| <a id="property-name"></a> `name` | `public` | `string` | **`Experimental`** |
| <a id="property-parentspanid"></a> `parentSpanId?` | `readonly` | `string` | **`Experimental`** Absent on a root span. |
| <a id="property-spanid-1"></a> `spanId` | `readonly` | `string` | **`Experimental`** |
| <a id="property-starttime"></a> `startTime` | `public` | `number` | **`Experimental`** Millisecond epoch. |
| <a id="property-status-1"></a> `status?` | `public` | `object` | **`Experimental`** |
| `status.code` | `public` | `SpanStatusCode` | - |
| `status.message?` | `public` | `string` | - |
| <a id="property-traceid-1"></a> `traceId` | `readonly` | `string` | **`Experimental`** Assignment to any of the three identity fields is ignored with a debug warning: rewriting ids orphans children that already shipped. |

### `SpanStatusCode`

> **SpanStatusCode** = `"ok"` \| `"error"`

**`Experimental`**

Outcome of the operation a span covers. A span that never has a status set is
exported as `unset`, which is not the same as `ok`.

 Subject to change in a minor release.

### `SpanTimeInput`

> **SpanTimeInput** = `number` \| `Date`

**`Experimental`**

A point in time, as a millisecond epoch number or a `Date`.

 Subject to change in a minor release.

### `SpecificQuestionBranching`

> **SpecificQuestionBranching** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="index"></a> `index` | `number` |
| <a id="type-4"></a> `type` | *typeof* `SurveyQuestionBranchingType.SpecificQuestion` |

### `StartSpanOptions`

**`Experimental`**

Options accepted by `startSpan` and `withSpan`.

 Subject to change in a minor release.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attributes-3"></a> `attributes?` | `SpanAttributes` | **`Experimental`** Attributes to set at span start. User-supplied keys win over the SDK's auto-attached context attributes. |
| <a id="property-kind-1"></a> `kind?` | `SpanKind` | **`Experimental`** What kind of work the span represents. **Default** `'internal'` |
| <a id="property-parent"></a> `parent?` | `string` \| `Span` | **`Experimental`** Parent of this span: either a span handle, or a raw W3C `traceparent` string to continue a trace started by another service. When omitted the parent is the currently active span, or none. Only handles returned by this SDK are honoured; any other `Span` yields an inert span. **Example** **Continue an inbound trace** `posthog.withSpan('POST /checkout', { parent: req.get('traceparent') }, handler)` |
| <a id="property-starttime-1"></a> `startTime?` | `SpanTimeInput` | **`Experimental`** Backdate the span's start. Values outside the representable range fall back to the current time; starts more than 24 hours old are warned about, because the server clamps them to receive time. |
| <a id="property-tracestate"></a> `tracestate?` | `string` | **`Experimental`** The W3C `tracestate` value accompanying a `traceparent`-string `parent`. Ignored when `parent` is a span handle — those inherit the parent's tracestate. Preserved opaquely and passed on to children. |

### `Survey`

> **Survey** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="appearance"></a> `appearance?` | `SurveyAppearance` |
| <a id="conditions"></a> `conditions?` | `object` |
| `conditions.actions?` | `object` |
| `conditions.actions.values` | `SurveyActionType`[] |
| `conditions.deviceTypes?` | `string`[] |
| `conditions.deviceTypesMatchType?` | `SurveyMatchType` |
| `conditions.events?` | `object` |
| `conditions.events.repeatedActivation?` | `boolean` |
| `conditions.events.values?` | `SurveyEventWithFilters`[] |
| `conditions.linkedFlagVariant?` | `string` |
| `conditions.seenSurveyWaitPeriodInDays?` | `number` |
| `conditions.selector?` | `string` |
| `conditions.url?` | `string` |
| `conditions.urlMatchType?` | `SurveyMatchType` |
| <a id="current_iteration"></a> `current_iteration?` | `number` \| `null` |
| <a id="current_iteration_start_date"></a> `current_iteration_start_date?` | `string` \| `null` |
| <a id="description-2"></a> `description?` | `string` |
| <a id="enable_partial_responses"></a> `enable_partial_responses?` | `boolean` \| `null` |
| <a id="end_date"></a> `end_date?` | `string` |
| <a id="feature_flag_keys"></a> `feature_flag_keys?` | `object`[] |
| <a id="id-1"></a> `id` | `string` |
| <a id="internal_targeting_flag_key"></a> `internal_targeting_flag_key?` | `string` |
| <a id="linked_flag_key"></a> `linked_flag_key?` | `string` |
| <a id="name"></a> `name` | `string` |
| <a id="questions"></a> `questions` | `SurveyQuestion`[] |
| <a id="schedule"></a> `schedule?` | `SurveySchedule` \| `null` |
| <a id="start_date"></a> `start_date?` | `string` |
| <a id="targeting_flag_key"></a> `targeting_flag_key?` | `string` |
| <a id="translations"></a> `translations?` | `Record`\<`string`, `SurveyTranslation`\> |
| <a id="type-5"></a> `type` | `SurveyType` |

### `SurveyActionType`

> **SurveyActionType** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="id-2"></a> `id` | `number` |
| <a id="name-1"></a> `name?` | `string` |
| <a id="steps"></a> `steps?` | `ActionStepType`[] |

### `SurveyAppearance`

> **SurveyAppearance** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="allowgoback"></a> `allowGoBack?` | `boolean` |
| <a id="autodisappear"></a> `autoDisappear?` | `boolean` |
| <a id="backbuttontext"></a> `backButtonText?` | `string` |
| <a id="backgroundcolor"></a> `backgroundColor?` | `string` |
| <a id="bordercolor"></a> `borderColor?` | `string` |
| <a id="displayintroscreen"></a> `displayIntroScreen?` | `boolean` |
| <a id="displaythankyoumessage"></a> `displayThankYouMessage?` | `boolean` |
| <a id="fontfamily"></a> `fontFamily?` | `string` |
| <a id="inputbackground"></a> `inputBackground?` | `string` |
| <a id="inputtextcolor"></a> `inputTextColor?` | `string` |
| <a id="introscreenbuttontext"></a> `introScreenButtonText?` | `string` |
| <a id="introscreendescription"></a> `introScreenDescription?` | `string` |
| <a id="introscreendescriptioncontenttype"></a> `introScreenDescriptionContentType?` | `SurveyQuestionDescriptionContentType` |
| <a id="introscreenheader"></a> `introScreenHeader?` | `string` |
| <a id="placeholder"></a> `placeholder?` | `string` |
| <a id="position"></a> `position?` | `SurveyPosition` |
| <a id="ratingbuttonactivecolor"></a> `ratingButtonActiveColor?` | `string` |
| <a id="ratingbuttoncolor"></a> `ratingButtonColor?` | `string` |
| <a id="shufflequestions"></a> `shuffleQuestions?` | `boolean` |
| <a id="skipbuttontext"></a> `skipButtonText?` | `string` |
| <a id="submitbuttoncolor"></a> `submitButtonColor?` | `string` |
| <a id="submitbuttontext"></a> `submitButtonText?` | `string` |
| <a id="submitbuttontextcolor"></a> `submitButtonTextColor?` | `string` |
| <a id="surveypopupdelayseconds"></a> `surveyPopupDelaySeconds?` | `number` |
| <a id="textcolor"></a> `textColor?` | `string` |
| <a id="thankyoumessageclosebuttontext"></a> `thankYouMessageCloseButtonText?` | `string` |
| <a id="thankyoumessagedescription"></a> `thankYouMessageDescription?` | `string` |
| <a id="thankyoumessagedescriptioncontenttype"></a> `thankYouMessageDescriptionContentType?` | `SurveyQuestionDescriptionContentType` |
| <a id="thankyoumessageheader"></a> `thankYouMessageHeader?` | `string` |
| <a id="widgetcolor"></a> `widgetColor?` | `string` |
| <a id="widgetlabel"></a> `widgetLabel?` | `string` |
| <a id="widgetselector"></a> `widgetSelector?` | `string` |
| <a id="widgettype"></a> `widgetType?` | `SurveyWidgetType` |

### `SurveyEventWithFilters`

| Property | Type |
| ------ | ------ |
| <a id="property-name-6"></a> `name` | `string` |
| <a id="property-propertyfilters"></a> `propertyFilters?` | `PropertyFilters` |

### `SurveyMatchType`

> **SurveyMatchType** = *typeof* `SurveyMatchType`\[keyof *typeof* `SurveyMatchType`\]

### `SurveyPosition`

> **SurveyPosition** = *typeof* `SurveyPosition`\[keyof *typeof* `SurveyPosition`\]

### `SurveyQuestion`

> **SurveyQuestion** = `BasicSurveyQuestion` \| `LinkSurveyQuestion` \| `RatingSurveyQuestion` \| `MultipleSurveyQuestion`

### `SurveyQuestionBase`

> **SurveyQuestionBase** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="branching"></a> `branching?` | `NextQuestionBranching` \| `EndBranching` \| `ResponseBasedBranching` \| `SpecificQuestionBranching` |
| <a id="buttontext"></a> `buttonText?` | `string` |
| <a id="description-3"></a> `description?` | `string` \| `null` |
| <a id="descriptioncontenttype"></a> `descriptionContentType?` | `SurveyQuestionDescriptionContentType` |
| <a id="id-3"></a> `id` | `string` |
| <a id="optional"></a> `optional?` | `boolean` |
| <a id="originalquestionindex"></a> `originalQuestionIndex` | `number` |
| <a id="question"></a> `question` | `string` |
| <a id="translations-1"></a> `translations?` | `Record`\<`string`, `SurveyQuestionTranslation`\> |
| <a id="validation"></a> `validation?` | `SurveyValidationRule`[] |

### `SurveyQuestionDescriptionContentType`

> **SurveyQuestionDescriptionContentType** = *typeof* `SurveyQuestionDescriptionContentType`\[keyof *typeof* `SurveyQuestionDescriptionContentType`\]

### `SurveyQuestionTranslation`

| Property | Type |
| ------ | ------ |
| <a id="property-buttontext"></a> `buttonText?` | `string` |
| <a id="property-choices"></a> `choices?` | `string`[] |
| <a id="property-description"></a> `description?` | `string` \| `null` |
| <a id="property-link"></a> `link?` | `string` \| `null` |
| <a id="property-lowerboundlabel"></a> `lowerBoundLabel?` | `string` |
| <a id="property-question"></a> `question?` | `string` |
| <a id="property-upperboundlabel"></a> `upperBoundLabel?` | `string` |

### `SurveyRatingDisplay`

> **SurveyRatingDisplay** = *typeof* `SurveyRatingDisplay`\[keyof *typeof* `SurveyRatingDisplay`\]

### `SurveySchedule`

> **SurveySchedule** = *typeof* `SurveySchedule`\[keyof *typeof* `SurveySchedule`\]

### `SurveyTranslation`

| Property | Type |
| ------ | ------ |
| <a id="property-backbuttontext"></a> `backButtonText?` | `string` |
| <a id="property-introscreenbuttontext"></a> `introScreenButtonText?` | `string` |
| <a id="property-introscreendescription"></a> `introScreenDescription?` | `string` |
| <a id="property-introscreenheader"></a> `introScreenHeader?` | `string` |
| <a id="property-name-7"></a> `name?` | `string` |
| <a id="property-skipbuttontext"></a> `skipButtonText?` | `string` |
| <a id="property-submitbuttontext"></a> `submitButtonText?` | `string` |
| <a id="property-thankyoumessageclosebuttontext"></a> `thankYouMessageCloseButtonText?` | `string` |
| <a id="property-thankyoumessagedescription"></a> `thankYouMessageDescription?` | `string` |
| <a id="property-thankyoumessageheader"></a> `thankYouMessageHeader?` | `string` |

### `SurveyType`

> **SurveyType** = *typeof* `SurveyType`\[keyof *typeof* `SurveyType`\]

### `SurveyValidationRule`

| Property | Type |
| ------ | ------ |
| <a id="property-errormessage"></a> `errorMessage?` | `string` |
| <a id="property-type-5"></a> `type` | `SurveyValidationType` |
| <a id="property-value-5"></a> `value?` | `number` |

### `SurveyValidationType`

> **SurveyValidationType** = *typeof* `SurveyValidationType`\[keyof *typeof* `SurveyValidationType`\]

### `SurveyWidgetType`

> **SurveyWidgetType** = *typeof* `SurveyWidgetType`\[keyof *typeof* `SurveyWidgetType`\]

### `TracesConfig`

**`Experimental`**

Configuration for distributed tracing, passed as the `traces` client option.
Tracing stays off until this object is supplied.

#### Example

```ts
const posthog = new PostHog('phc_...', { traces: { serviceName: 'checkout-api' } })
```

 Subject to change in a minor release.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-beforespansend"></a> `beforeSpanSend?` | `BeforeSpanSendFn` \| `BeforeSpanSendFn`[] | **`Experimental`** Runs on every finished span before it is queued. Edit the span in place, or return `null` to drop it. An array runs left to right, and the first hook to return `null` stops the chain. This is the place to scrub sensitive attributes, so a hook that throws drops the span rather than exporting an unscrubbed one. **Example** **Drop health checks and redact a header** `traces: { beforeSpanSend: (span) => { if (span.attributes['http.route'] === '/health') return null delete span.attributes['http.request.header.authorization'] return span }, }` |
| <a id="property-environment-1"></a> `environment?` | `string` | **`Experimental`** Deployment environment (e.g. `'production'`, `'staging'`), attached as OTLP `deployment.environment`. |
| <a id="property-flushintervalms-1"></a> `flushIntervalMs?` | `number` | **`Experimental`** How often queued spans are flushed, in milliseconds. Spans also flush when the queue reaches `maxExportBatchSize` and on `shutdown()`. **Default** `5000` |
| <a id="property-maxattributesperspan"></a> `maxAttributesPerSpan?` | `number` | **`Experimental`** Maximum user-supplied attributes on a single span. Attributes the SDK attaches itself — `posthogDistinctId`, `sessionId` and friends — are exempt and are never evicted, because they are what links a span to a person and a session. On overflow the earliest-set attributes are kept and later ones are dropped, with the number dropped reported on the exported span. **Default** `128` |
| <a id="property-maxattributevaluelength"></a> `maxAttributeValueLength?` | `number` | **`Experimental`** Maximum length of a string attribute value. Longer values are truncated, and the bound reaches every string the value contains, including the ones nested inside arrays and objects. It applies to span attributes, event attributes, span names, event names, status messages and resource attributes alike — including `exception.stacktrace`. The bound is what keeps one large value from making a span too large for the ingestion endpoint, which drops an oversized span whole. **Default** `8192` |
| <a id="property-maxeventsperspan"></a> `maxEventsPerSpan?` | `number` | **`Experimental`** Maximum events on a single span. On overflow the earliest events are kept and later ones are dropped, with the number dropped reported on the exported span. The cap is absolute: an `exception` event the SDK records on your behalf spends an ordinary slot like any other, so a span that fills its events and then throws keeps its `error` status but not the exception detail. Raise the cap on spans that record many events and can also fail. **Default** `128` |
| <a id="property-maxexportbatchsize"></a> `maxExportBatchSize?` | `number` | **`Experimental`** Maximum spans per outbound request, and the queue depth that triggers an immediate flush. On a 413 the SDK halves this, retries the same spans, then ramps back up. **Default** `512` |
| <a id="property-maxlivespans"></a> `maxLiveSpans?` | `number` | **`Experimental`** Bound on how many spans may be live (started but not ended) at once. At the bound `startSpan` returns an inert handle, so code that leaks spans cannot grow the SDK's bookkeeping without limit. The SDK tracks only an id and a timestamp per live span, never the span itself, so a high bound is inexpensive. **Default** `10000` |
| <a id="property-maxqueuesize"></a> `maxQueueSize?` | `number` | **`Experimental`** Bound on the in-memory export queue. When it is full the incoming span is dropped rather than evicting a queued one, whose children may already have been exported. Never lower than `maxExportBatchSize`. **Default** `2048` |
| <a id="property-maxspanagems"></a> `maxSpanAgeMs?` | `number` | **`Experimental`** Age at which a live span counts as leaked, in milliseconds. Checked only once `maxLiveSpans` is reached: spans this old are then evicted and never exported, and their slots are returned so one leak cannot disable tracing for the rest of the process. Below the bound, a long span that ends is exported as usual. Measured as monotonic elapsed time since `startSpan`, so a caller-supplied `startTime` neither ages a span early nor exempts it. **Default** `3600000` |
| <a id="property-resourceattributes-1"></a> `resourceAttributes?` | `SpanAttributes` | **`Experimental`** Extra OTLP resource attributes attached to every batch. A string `service.name`, `service.version` or `deployment.environment` here wins over the `serviceName` / `serviceVersion` / `environment` fields — set it either way. `telemetry.sdk.*` is SDK-controlled and always wins. |
| <a id="property-servicename-1"></a> `serviceName?` | `string` | **`Experimental`** Name of the service producing these spans, attached as the OTLP `service.name` resource attribute. PostHog groups operations by service and span name, so this is what makes spans attributable. **Default** `'unknown_service'` |
| <a id="property-serviceversion-1"></a> `serviceVersion?` | `string` | **`Experimental`** Service version, attached as OTLP `service.version`. |

### `UnresolvedFlagReason`

> **UnresolvedFlagReason** = `"experience_continuity"` \| `"unsupported_definition"` \| `"missing_context"` \| `"unresolved_dependency"`

Why local evaluation couldn't resolve a flag.

When more than one cause applies, the SDK reports the first matching reason in this order:

| Reason | Cause |
| --- | --- |
| `experience_continuity` | The flag uses experience continuity, which local evaluation can't resolve. |
| `unsupported_definition` | The flag uses a rule local evaluation doesn't support, such as a static cohort, an unknown operator, or a circular or missing dependency. |
| `unresolved_dependency` | A dependency flag has a loaded definition but stayed unresolved. |
| `missing_context` | The call didn't pass a person property, group property, or device ID the flag needs, or passed an unusable value. |

### `UnsetPersonPropertiesMessage`

> **UnsetPersonPropertiesMessage** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="distinctid-6"></a> `distinctId` | `string` | User distinct ID. Falls back to `withContext()` when missing or blank. |
| <a id="options-7"></a> `options?` | `EventOptions` | Processing options sent with this event to capture v1. |
| <a id="properties-7"></a> `properties` | `string` \| `string`[] | Property name or list of property names to remove from the person profile (`$unset`). |

### `V1EventOptions`

The `options` object on a Capture V1 event: the caller's options plus any legacy
`$`-prefixed option properties lifted by the transform. Values are sent unchanged.
Always serialized as an object (`{}` when empty), never `null`.

#### Indexable

> \[`key`: `string`\]: `JsonType` \| `undefined`

Additional capture options, sent to capture v1 unchanged.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-cookieless_mode"></a> `cookieless_mode?` | `boolean` | Whether to process this event in cookieless mode. |
| <a id="property-disable_skew_correction"></a> `disable_skew_correction?` | `boolean` | Whether to disable server-side timestamp skew correction for this event. |
| <a id="property-process_person_profile"></a> `process_person_profile?` | `boolean` | Whether to create or update a person profile for this event. |

### `Without`

> **Without**\<`T`\> = `{ [K in keyof T]?: never }`

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-17"></a> `T` |
