---
title: "Migrate the React Native SDK from 4.x.x to 5.0.0"
sidebar: Docs
showTitle: true
---

The React Native SDK 5.x.x sends analytics and AI events to the [capture v1](https://posthog.com/docs/api/capture-v1) endpoints, `/i/v1/analytics/events` and `/i/v1/ai/events`. It also aligns the feature flag API with `@posthog/react` and the native SDKs (posthog-ios 4.x.x, posthog-android 4.x.x, and posthog_flutter 6.x.x), and removes deprecated options.

On posthog.com, use the copy page button at the top right to work through this with your agents.

You don't need to make every change on the day you upgrade your SDK. Changes fall in these categories:

- **Before you upgrade**: These are changes you should make before you upgrade your SDK to 5.x.x.
- **During your upgrade**: These are changes that you need to make in the same PR that upgrades your SDK version.
- **Follow ups**: These are changes you can make in follow-up PRs. 5.x.x still accepts the legacy option properties and `$ai_` events on `capture()`.

## Checklist

Read the checklist first, then the sections that apply to you.

**Before you upgrade**

- [ ] You send events through a reverse proxy, or to a self-hosted PostHog → [Prepare your proxy](#prepare-your-proxy)
- [ ] You call `captureTraceFeedback()` or `captureTraceMetric()`, which now send through `captureAi()` to `/i/v1/ai/events` → [Prepare your proxy](#prepare-your-proxy) and [Send AI events with captureAi](#send-ai-events-with-captureai)
- [ ] You set `Authorization`, `User-Agent`, `Content-Type`, `Content-Encoding`, or a `PostHog-` header the SDK sets in `requestHeaders`, and expect capture requests to carry it → [Prepare your proxy](#prepare-your-proxy)
- [ ] You pass a personal API key (`phx_...`) as the project token → [Use a project token](#use-a-project-token)
- [ ] You build for iOS or Android with React Native older than 0.75, or build for iOS with Xcode older than 26 (older than 26.3 with CocoaPods) or a deployment target below iOS 15 → [Check your toolchain](#check-your-toolchain)
- [ ] You send distinct IDs or event names over 200 UTF-8 bytes, such as a JWT as the distinct ID → [Shorten long IDs](#shorten-long-ids)
- [ ] You read `enabled` from `getFeatureFlagResult()` or `getAllFeatureFlags()` for a flag whose variant is an empty string, or filter on `$active_feature_flags` → [Rename empty variants](#rename-empty-variants)

**During your upgrade**

- [ ] Your iOS or Android app doesn't have `@posthog/react-native-plugin` 3.0.0 or later, or uses `posthog-react-native-session-replay` → [Upgrade the native plugin](#upgrade-the-native-plugin)
- [ ] You pass `apiKey` to `PostHogProvider`, or set `evaluationEnvironments`, `disableRemoteConfig`, `disable_capture_url_hashes`, `sessionReplayConfig.iOSdebouncerDelayMs`, `sessionReplayConfig.androidDebouncerDelayMs`, `sessionReplayConfig.screenshotModeBackgroundCapture`, or `autocapture.navigationRef` → [Fix removed APIs](#fix-removed-apis)
- [ ] You call `useNavigationTracker()` with a `navigationRef` argument → [Fix removed APIs](#fix-removed-apis)
- [ ] You call `identify()` without a distinct ID → [Fix identify calls](#fix-identify-calls)
- [ ] You call `getFeatureFlagPayload()`, `getFeatureFlags()`, `getFeatureFlagPayloads()`, `getFeatureFlagsAndPayloads()`, `onFeatureFlag()`, or `overrideFeatureFlag()`, or read `getFeatureFlagDetails()` → [Fix flag calls](#fix-flag-calls)
- [ ] You pass `sendEvent` to `getFeatureFlag()`, `getFeatureFlagResult()`, or `isFeatureEnabled()` → [Fix flag calls](#fix-flag-calls)
- [ ] You call `onFeatureFlags()` or `reloadFeatureFlagsAsync()` → [Update onFeatureFlags callbacks](#update-onfeatureflags-callbacks)
- [ ] You use the `useFeatureFlag()`, `useFeatureFlags()`, or `useFeatureFlagWithPayload()` hooks → [Replace feature flag hooks](#replace-feature-flag-hooks)
- [ ] You call `getAllFeatureFlags()`, which returns `undefined` until flags are cached → [Check getAllFeatureFlags results](#check-getallfeatureflags-results)
- [ ] You check `getFeatureFlag(key) === false`, `isFeatureEnabled(key) === undefined`, or `isFeatureEnabled(key) ?? fallback` for a flag that isn't in the loaded flags → [Check missing flags](#check-missing-flags)
- [ ] You read a feature flag payload that isn't valid JSON, or bootstrap string payloads → [Check flag payloads](#check-flag-payloads)
- [ ] You filter insights, cohorts, or actions on `$used_bootstrap_value` or `$active_feature_flags` → [Update flag filters](#update-flag-filters)
- [ ] You rely on `flush()` or `shutdown()` rejecting when delivery fails, or on `posthog.on('error')` firing for network errors → [Update error handling](#update-error-handling)
- [ ] You rely on the default `flushInterval` (10 seconds) or `maxBatchSize` (100), or on `fetchRetryCount` or `fetchRetryDelay` for events → [Check retries and batches](#check-retries-and-batches)
- [ ] You set `$process_person_profile`, `$cookieless_mode`, `$ignore_sent_at`, or `$product_tour_id` to a value PostHog can't read, such as `'maybe'` → [Check event values](#check-event-values)
- [ ] You send `null` property values → [Check event values](#check-event-values)
- [ ] You pass your own event `uuid` → [Check event values](#check-event-values)
- [ ] You register or pass `$session_id`, or a `$window_id` that isn't a string → [Check event values](#check-event-values)
- [ ] You read `$session_id` or `$window_id` from the raw request body, for example in a proxy → [Check event values](#check-event-values)
- [ ] You register or pass a property the SDK also sets, such as `$os_name`, `$lib`, `$lib_version`, `$geoip_disable`, or `$recording_status` → [Check property precedence](#check-property-precedence)
- [ ] You register `$is_identified` or `$process_person_profile` → [Check person processing](#check-person-processing)
- [ ] You pass `$groups` in the properties of `capture()`, `screen()`, `captureException()`, or `identify()` → [Check per-event groups](#check-per-event-groups)
- [ ] You use `Application Opened`, `Application Became Active`, or `Application Backgrounded` events in insights, cohorts, actions, survey display conditions, session replay event triggers, `before_send`, or `on('capture')` → [Update lifecycle filters](#update-lifecycle-filters)
- [ ] You create clients with more than one project token → [Check stored state](#check-stored-state)
- [ ] You might go back to 4.x.x after you ship 5.x.x → [Plan your rollback](#plan-your-rollback)

**Follow ups**

- [ ] You set legacy option properties like `$process_person_profile` → [Move to event options](#move-to-event-options)
- [ ] You send `$ai_` events with `capture()` → [Send AI events with captureAi](#send-ai-events-with-captureai)

## Before you upgrade

### Prepare your proxy

posthog-react-native 5.x.x sends events to these endpoints:

| Method                                                                                            | 4.x.x     | 5.x.x                    |
| ------------------------------------------------------------------------------------------------- | --------- | ------------------------ |
| `capture`, `identify`, `alias`, `group`, `screen`, `captureException` and the other event methods | `/batch/` | `/i/v1/analytics/events` |
| `captureAi` (new)                                                                                 | None      | `/i/v1/ai/events`        |
| `captureTraceFeedback`, `captureTraceMetric`                                                      | `/batch/` | `/i/v1/ai/events`        |

Feature flag, remote config, survey, and session replay requests are unchanged.

If you self-host PostHog, check that it serves `/i/v1/analytics/events` before you upgrade. It must also serve `/i/v1/ai/events` if you use `captureAi()`, `captureTraceFeedback()`, or `captureTraceMetric()`.

Responses to capture requests work like this:

- **A `404`.** Events stay queued. The SDK resends them with backoff until the queue is full, then drops the oldest.
- **A `400`, `401`, `403`, or `405`.** The SDK drops the events.
- **Warnings.** The first `404` and the first `401` from each endpoint print a warning, even without `debug: true`. The warning names the path your proxy must serve, or the `Authorization` header it must forward.
- **Debug logs.** With `debug: true`, the SDK also logs why it keeps events, such as `HTTP 404`.

If you send events through your own reverse proxy, update it before you upgrade:

- **Forward both routes.** Forward `/i/v1/analytics/events` and `/i/v1/ai/events` to PostHog.
- **Pass `Authorization` through.** Pass it through unchanged when it starts with `Bearer phc_`, or is `Bearer <your project token>` for a token older than the `phc_` prefix. The project token is no longer in the request body, and PostHog answers `401` without it.
- **Pass the other headers through.** Pass every `PostHog-*` header, `Content-Type`, `Content-Encoding`, and `User-Agent` through unchanged. PostHog answers `400` without them.
- **Allow the new CORS headers.** On react-native-web, if your proxy answers CORS preflight requests with a fixed `Access-Control-Allow-Headers` list, add `Authorization`, `PostHog-Sdk-Info`, `PostHog-Attempt`, `PostHog-Request-Id`, and `PostHog-Request-Timestamp` to it. Keep `Content-Type`, `Content-Encoding`, and any `requestHeaders` you set in the list too. 4.x.x didn't send the new headers on capture requests. Without them, the browser blocks every capture request, and events stay queued.
- **Pass the response through.** Return PostHog's status code, response body, and `Retry-After` and `PostHog-Max-Event-Bytes` headers unchanged. The SDK drops a batch whose `2xx` response has no PostHog `results` body. It waits as long as `Retry-After` asks, up to 30 seconds, before it resends. `PostHog-Max-Event-Bytes` is your project's size limit for AI events.
- **Expose `Retry-After` and `PostHog-Max-Event-Bytes`.** On react-native-web, if your proxy sets its own CORS response headers, add `Access-Control-Expose-Headers: Retry-After, PostHog-Max-Event-Bytes`, or the browser hides them from the SDK.
- **Forward the client IP.** Forward it in `X-Forwarded-For`, or PostHog geolocates every event to your proxy.
- **Accept large request bodies.** Analytics requests carry up to 5 MiB of events. Accept bodies of at least 52,800,000 bytes on `/i/v1/ai/events`: 48,000,000 bytes of properties plus the rest of the event and the request, which is capture's own limit for AI requests.
- **Don't redirect capture requests.** Answer them directly. React Native's fetch follows every redirect, including one to another origin, so a redirect can send your `requestHeaders` to that origin. The native SDKs follow only same-origin `307` and `308` redirects.

`Authorization`, `User-Agent`, `Content-Type`, `Content-Encoding`, and the `PostHog-` headers the SDK sets no longer reach capture requests from `requestHeaders`. The SDK sets its own.

Other `requestHeaders` still reach capture requests, and feature flag requests still get all of them. If you authenticate your proxy with one of these headers in `requestHeaders`, use another header, such as `X-Proxy-Token`, and have your proxy remove it before it forwards the request to PostHog.

PostHog's managed reverse proxy already does all of this. See the [proxy guides](https://posthog.com/docs/advanced/proxy).

### Use a project token

A personal API key (`phx_...`) passed as the project token now disables the client, as in posthog-node, posthog-ios, and posthog-android. The SDK logs `A personal API key ("phx_...") was passed where the project token ("phc_...") belongs. The client will be disabled.`

In 4.x.x, the SDK sent the key to PostHog with its requests. Pass your project token (`phc_...`) from your project settings ([US](https://us.posthog.com/settings/project-details#variables) or [EU](https://eu.posthog.com/settings/project-details#variables)) instead.

### Check your toolchain

`@posthog/react-native-plugin` 3.0.0 or later needs React Native 0.75 or later, Xcode 26 or later (26.3 or later with CocoaPods), and iOS 15 or later. 5.x.x uses this plugin on iOS and Android (see [Upgrade the native plugin](#upgrade-the-native-plugin)).

The plugin pulls posthog-ios through Swift Package Manager. See its [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/react-native-plugin/MIGRATION.md) for its own steps.

### Shorten long IDs

PostHog drops an event whose distinct ID or name is over 200 UTF-8 bytes (`distinct_id_too_large`, `event_name_too_long`), and `posthog.on('error')` reports it. In 4.x.x, capture shortened the distinct ID and kept the event.

If you identify users with a long ID, such as a JWT, switch to a short stable ID, such as your database user ID, or hash it before you upgrade. Otherwise every event for that user is dropped. Don't shorten a JWT, because the part you keep can still contain readable claims.

### Rename empty variants

A flag whose variant is an empty string reads as disabled everywhere in 5.x.x, so rename the variant before you upgrade.

- **`isFeatureEnabled()`.** It already read the flag as disabled in 4.x.x.
- **`enabled`.** It's `false` in `getFeatureFlagResult()`, `getAllFeatureFlags()`, and `useFeatureFlagResult()`.
- **Captured events.** They leave the flag out of `$active_feature_flags`. Disabled flags are also left out of `$active_feature_flags`.

## During your upgrade

### Upgrade the native plugin

5.x.x needs `@posthog/react-native-plugin` 3.0.0 or later, a peer dependency, for gzip, session replay, and other native features. Install it in every iOS and Android app, even without session replay. 5.x.x no longer falls back to `posthog-react-native-session-replay`.

Remove the old package and install the plugin:

```sh
npm uninstall posthog-react-native-session-replay
npm install @posthog/react-native-plugin@^3
```

Then run `pod install` in `ios`, or `npx expo prebuild --clean`. If you set them, remove `pod 'PostHog'` from your Podfile and `posthog.useSpm` from `ios/Podfile.properties.json`. See the plugin's [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/react-native-plugin/MIGRATION.md) for its own build steps.

What the SDK does depends on the plugin:

- **With the plugin.** The SDK gzips its analytics, AI, and log requests on iOS and Android, as 4.x.x already did on react-native-web. `disableCompression: true` turns analytics compression off.
- **Without the plugin.** On iOS and Android, requests are sent uncompressed, as in 4.x.x. Session replay, native crash capture, and push notification capture stay off. With `posthog.debug(true)`, the SDK logs this for gzip, session replay, and native crash capture.
- **With a plugin older than 3.0.0.** The SDK ignores it the same way, with a warning that asks you to upgrade it. The SDK then doesn't call the native SDK at all, so `reset()` and `optOut()` don't unregister a push token that the native SDK registered under 4.x.x.

If you use push notifications, upgrade the plugin before you ship 5.x.x.

### Fix removed APIs

5.x.x removes these options and APIs:

| 4.x.x                                                                                    | 5.x.x                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<PostHogProvider apiKey="phc_…">`                                                       | `<PostHogProvider projectToken="phc_…">`. In JavaScript, a leftover `apiKey` prop is ignored with a warning and the client is disabled.                                                                                                                                                                           |
| `evaluationEnvironments`                                                                 | `evaluationContexts`                                                                                                                                                                                                                                                                                              |
| `disableRemoteConfig`                                                                    | Remove it. It had no effect.                                                                                                                                                                                                                                                                                      |
| `disable_capture_url_hashes`                                                             | Remove it. It had no effect: React Native doesn't capture page URLs.                                                                                                                                                                                                                                              |
| `sessionReplayConfig.iOSdebouncerDelayMs`, `sessionReplayConfig.androidDebouncerDelayMs` | `sessionReplayConfig.throttleDelayMs`, which applies to both platforms. Without it, 4.x.x used the larger of the two, so set it to that value to keep the same timing.                                                                                                                                            |
| `sessionReplayConfig.screenshotModeBackgroundCapture: true`                              | Remove it. posthog-ios 4.0.0 removed background capture. `sessionReplayConfig.iOSCaptureMethod` takes `'standard'` (the default) or experimental `'gpu'`.                                                                                                                                                         |
| `autocapture.navigationRef`, the `PostHogNavigationRef` type                             | Remove it. With `captureScreens`, put `PostHogProvider` inside the `NavigationContainer` (`@react-navigation/native` v6 and below), or capture screens manually with `screen()`. See [capturing screen views](https://posthog.com/docs/product-analytics/capture-events?tab=React+Native#capturing-screen-views). |
| `useNavigationTracker(options, navigationRef, client)`                                   | `useNavigationTracker(options, client)`. In JavaScript, a leftover `navigationRef` second argument is read as the client: screens aren't tracked and a `[PostHog] useNavigationTracker received a client without screen()` error is logged. A third-argument `client` is ignored, so remove `navigationRef`.      |

### Fix identify calls

`identify()` takes a required distinct ID, like posthog-ios, posthog-android, and posthog_flutter. In 4.x.x the type let you leave it out. `identify()` then did nothing, and `identify(undefined, properties)` set person properties.

Call `setPersonProperties()` to set person properties instead:

```ts
// 4.x
posthog.identify(undefined, { plan: 'pro' })

// 5.0
posthog.setPersonProperties({ plan: 'pro' })
```

An empty or whitespace-only distinct ID, such as `identify('')` or `identify('   ')`, logs a warning and is ignored. 4.x.x saved the blank distinct ID or sent `$set` for the current user.

### Fix flag calls

5.x.x removes these feature flag methods and options:

| 4.x.x                                                                                        | 5.x.x                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getFeatureFlagPayload(key)`                                                                 | `getFeatureFlagResult(key, { sendFeatureFlagEvent: false })?.payload`                                                                                                                                              |
| `getFeatureFlags()`, `getFeatureFlagPayloads()`, `getFeatureFlagsAndPayloads()`              | `getAllFeatureFlags()`, which returns a list of `{ key, enabled, variant, payload }`. See [Check getAllFeatureFlags results](#check-getallfeatureflags-results).                                                   |
| `onFeatureFlag(key, cb)`                                                                     | `onFeatureFlags(() => { const result = posthog.getFeatureFlagResult(key); if (result) cb(result.variant ?? result.enabled) })`. Unlike 4.x.x, a flag missing from the loaded flags doesn't call `cb` with `false`. |
| `overrideFeatureFlag(overrides)`                                                             | `updateFlags(...)`, with `disableRemoteFeatureFlags: true` so the next load doesn't replace the values. Overrides set with `overrideFeatureFlag()` in 4.x.x are cleared on upgrade.                                |
| `getFeatureFlagDetails()`                                                                    | Internal, left out of the docs, and may change in any release. Use `getAllFeatureFlags()`, or `getFeatureFlagResult(key)` for one flag.                                                                            |
| `{ sendEvent: false }` on `getFeatureFlag()`, `getFeatureFlagResult()`, `isFeatureEnabled()` | `{ sendFeatureFlagEvent: false }`. TypeScript rejects `sendEvent`. Plain JavaScript still accepts it, but rename it.                                                                                               |

### Update onFeatureFlags callbacks

The `onFeatureFlags()` callback gets one object, like posthog-ios, posthog-android, and posthog_flutter:

```ts
// 4.x
posthog.onFeatureFlags((flags) => {
  if (flags['new-checkout']) showNewCheckout()
})

// 5.0
posthog.onFeatureFlags(({ flags, variants, errorsLoading }) => {
  if (variants['new-checkout']) showNewCheckout()
})
```

- **`flags`.** It lists the keys of enabled flags. Disabled flags are left out, so read them with `getFeatureFlagResult(key)`.
- **`variants`.** It maps each enabled flag to `true` or its variant.
- **`errorsLoading`.** It's `true` when the latest load failed. `flags` and `variants` then hold the last known values, which are empty if none were cached.

`reloadFeatureFlagsAsync()` resolves with the same object. In 4.x.x it resolved with the flag map, or `undefined` when the load failed.

A callback registered after flags have loaded is also called once with the current values, right after `onFeatureFlags()` returns. If your 4.x.x code read flags both in the callback and right after registering it, that work now runs twice, so keep callbacks idempotent.

### Replace feature flag hooks

The hooks match `@posthog/react`:

| 4.x.x                               | 5.x.x                                                                                                                                                                                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useFeatureFlag(key)` for the value | `useFeatureFlagVariantKey(key)`                                                                                                                                                                                                              |
| `useFeatureFlag(key)` for on/off    | `useFeatureFlagEnabled(key)`                                                                                                                                                                                                                 |
| `useFeatureFlags()`                 | `useActiveFeatureFlags()` for the enabled flag keys                                                                                                                                                                                          |
| `useFeatureFlagWithPayload(key)`    | `useFeatureFlagResult(key)`, which returns `{ key, enabled, variant, payload }` (or `undefined`) instead of a `[value, payload]` tuple, or `useFeatureFlagPayload(key)` for the payload alone. The `FeatureFlagWithPayload` type is removed. |

For a flag that isn't in the loaded flags, `useFeatureFlag()` returned `false`. `useFeatureFlagVariantKey()` and `useFeatureFlagEnabled()` return `undefined` instead, or the default you pass to `useFeatureFlagEnabled()`. Check for a falsy value rather than `=== false`.

The hooks follow `@posthog/react`, so before flags load `useFeatureFlagEnabled(key)` returns `undefined` while `isFeatureEnabled(key)` returns `false`.

`useFeatureFlagEnabled(key, defaultValue?, client?)` takes the client third. In JavaScript, `useFeatureFlagEnabled(key, client)` reads the client as the default, so call `useFeatureFlagEnabled(key, undefined, client)`.

`useFeatureFlagResult()` keeps its shape, and reads an empty-string variant as disabled (see [Rename empty variants](#rename-empty-variants)).

### Check getAllFeatureFlags results

`getAllFeatureFlags()` returns `undefined` until flags are cached: before the first successful load, after a first load that failed or was quota-limited, and after `reset()` until flags reload. In 4.x.x it returned an empty list in all of these cases.

Flags are cached once a load succeeds or flags are bootstrapped. An empty list then means no flags apply to the user.

Check for `undefined` before you read the list:

```ts
const results = posthog.getAllFeatureFlags()
if (results === undefined) {
  // flags haven't loaded yet; wait for onFeatureFlags() or reloadFeatureFlagsAsync()
} else {
  // results lists every loaded flag, and is empty when none apply
}
```

Where you only iterate, use `posthog.getAllFeatureFlags() ?? []`.

To build the 4.x.x maps from `getAllFeatureFlags()`:

```ts
const results = posthog.getAllFeatureFlags() ?? []
const flags = Object.fromEntries(results.map((r) => [r.key, r.variant ?? r.enabled]))
const payloads = Object.fromEntries(
  results.filter((r) => r.enabled && r.payload !== null).map((r) => [r.key, r.payload])
)
```

### Check missing flags

For a flag that isn't in the loaded flags, `getFeatureFlag()` returns `undefined` and `isFeatureEnabled()` returns `false`, like posthog-ios, posthog-android, and posthog_flutter:

| Call                        | 4.x.x before flags load | 4.x.x after a load that returned flags | 5.x.x                                      |
| --------------------------- | ----------------------- | -------------------------------------- | ------------------------------------------ |
| `getFeatureFlag(key)`       | `undefined`             | `false`                                | `undefined`                                |
| `isFeatureEnabled(key)`     | `undefined`             | `false`                                | `false`, or `defaultValue` if you pass one |
| `getFeatureFlagResult(key)` | `undefined`             | `undefined`                            | `undefined`                                |

This also covers a failed first load and globally inactive flags, which `/flags` leaves out. A flag that has a value, including `false`, reads as before.

To tell a flag that's off from one with no value, use `getFeatureFlagResult(key)`. It returns `undefined` only when there's no value.

- **Where you mean "off".** Replace `getFeatureFlag(key) === false` with `getFeatureFlagResult(key)?.enabled === false`.
- **Where you mean "no value yet".** Replace `isFeatureEnabled(key) === undefined` with `getFeatureFlagResult(key) === undefined`.
- **Fallbacks.** A 4.x.x `isFeatureEnabled(key) ?? fallback` never reaches `fallback` in 5.x.x, since the call returns `false`. Pass it as `isFeatureEnabled(key, { defaultValue: fallback })`.

### Check flag payloads

- **Invalid JSON.** A payload that isn't valid JSON, including an empty one, reads as `null`. In 4.x.x it read as its raw string.
- **Valid JSON.** Valid JSON payloads, including `"text"` with quotes, `false`, `0`, and `null`, read as before.
- **Bootstrapped payloads.** A string payload in `bootstrap.featureFlagPayloads` stays a string. `"123"` reads as `"123"`, where 4.x.x read it as `123`.

### Update flag filters

- **`$used_bootstrap_value`.** `$feature_flag_called` events carry `$used_bootstrap_value` only for a flag set in `bootstrap.featureFlags`, as posthog-ios and posthog-android send it. In 4.x.x every `$feature_flag_called` event carried it. To find flag calls for bootstrapped flags, filter on `$feature_flag_bootstrapped_response` being set.
- **`$active_feature_flags`.** Captured events leave disabled flags, and flags whose variant is an empty string, out of `$active_feature_flags` (see [Rename empty variants](#rename-empty-variants)).

### Update error handling

`flush()` and `shutdown()` no longer reject when delivery fails. Events either stay queued for a later send, or are dropped and reported through `posthog.on('error')`.

`posthog.on('error')` no longer fires for network errors or retryable statuses while events stay queued. It still fires for dropped events, with a different error that has no `response`. The error carries `endpoint`, `requestId`, and these fields:

- **`drops`.** Events rejected one by one, each with its `uuid` and `details`.
- **`retryExhausted`.** The uuids of events lost when a whole batch failed, such as on a `400` or `401`.
- **`cause`.** The error behind a whole-batch failure.

Read the new fields in your handler:

```ts
// 4.x
posthog.on('error', (err) => report(err.response?.status))

// 5.0
posthog.on('error', (err) => report(err.message, (err.drops?.length ?? 0) + (err.retryExhausted?.length ?? 0)))
```

### Check retries and batches

- **Send interval and batch size.** Queued events are sent every 30 seconds instead of every 10, and at most 50 per request instead of 100, like posthog-ios and posthog-android. Pass `flushInterval: 10000` and `maxBatchSize: 100` to keep the 4.x.x timing. A queue of `flushAt` events (20 by default) is still sent right away.
- **Retries.** Events stay queued when a send gets no response, a `404`, `408`, `429`, `500`, `502`, `503`, or `504`, or a `retry` result. They're sent again after a wait of about 1 second, doubling to 30 seconds, with no attempt limit. The wait is longer if the server's `Retry-After` asks, up to 30 seconds.
- **Retry options.** `fetchRetryCount` and `fetchRetryDelay` no longer apply to events.
- **Request size.** Each request carries up to 5 MiB of events. A batch that gets a `413` is split and sent again. A single event that gets a `413` is dropped, except a `captureAi()` event, which the SDK sends once more without its AI content.
- **Early sends.** The SDK sends as soon as 5 MiB of events is queued, without waiting for `flushAt`.
- **Timeouts.** A batch whose request reaches `requestTimeout` is sent again in batches half the size, so a slow network still delivers it.

### Check event values

- **Option values.** 5.x.x sends `$process_person_profile`, `$cookieless_mode`, `$ignore_sent_at`, and `$product_tour_id` as event options (see [Move to event options](#move-to-event-options)). PostHog reads common forms of a value, such as `'1'`, `'false'`, or `0` for a boolean. It drops an event whose option value it can't read (`invalid_options`), such as `$cookieless_mode: 'maybe'` or `$product_tour_id: 1.5`, and `posthog.on('error')` reports it. 4.x.x sent the value as a property. Pass `true` or `false` for `$process_person_profile`, `$cookieless_mode`, and `$ignore_sent_at`, and a string for `$product_tour_id`.
- **`null` and `undefined` properties.** `null` and `undefined` property values are left off events. Inside `$set`, `$set_once`, and `$group_set`, a `null` still clears the property. Array elements keep their positions.
- **Event UUIDs.** Event uuids are sent in lowercase. A `uuid` you pass that isn't a valid UUID is replaced with a new one.
- **Top-level session and window IDs.** `$session_id` and `$window_id` are sent as the top-level `session_id` and `window_id` fields of the event, like posthog-ios and posthog-android 4.x.x. In 4.x.x they were sent as properties. A `$window_id` that isn't a string, such as a number, or a `$session_id` that `before_send` sets to one, is dropped with a console warning, and the event is sent without it.
- **Your own `$session_id`.** A registered or caller `$session_id` is sent on that event instead of the SDK's session ID. A `null`, blank, or non-string one counts as unset. In 4.x.x the SDK's session ID always won.

### Check property precedence

5.x.x sets properties on events the way posthog-ios 4.x.x, posthog-android 4.x.x, and posthog_flutter 6.x.x do.

- **SDK properties.** A registered property replaces the SDK's own value of the same name, such as `$os_name`, `$app_version`, `$screen_width`, `$feature/<key>`, or `$active_feature_flags`. A property passed on the call wins over both. In 4.x.x the SDK's value replaced a registered one. Unregister a property to send the SDK's value again.
- **`$lib` and `$lib_version`.** The SDK fills them as a pair after your properties. A `$lib` you pass or register without `$lib_version` is sent without one, so the SDK's version isn't attributed to another library. A `$lib_version` without `$lib` is replaced by the SDK's pair. In 4.x.x the SDK's pair replaced a registered one, and a caller `$lib` got the SDK's `$lib_version`.
- **`$geoip_disable`.** A registered or caller `$geoip_disable` wins over the `disableGeoip` option. A per-call `disableGeoip` capture option wins over the `disableGeoip` option and a registered value, and is sent as `$geoip_disable: true` or `false`. A `$geoip_disable` passed on the call wins over all of them. In 4.x.x `disableGeoip: true` always sent `$geoip_disable: true`, and a per-call `disableGeoip: false` sent nothing.
- **Session replay debug properties.** A registered or caller `$recording_status` or `$sdk_debug_*` property wins over the SDK's session replay debug value, except `$sdk_debug_pending_queue_size`, which the SDK always sets. In 4.x.x the SDK's values replaced them.

### Check person processing

5.x.x sets person processing on events the way posthog-ios 4.x.x, posthog-android 4.x.x, and posthog_flutter 6.x.x do.

- **Your values win.** A registered or caller `$is_identified` or `$process_person_profile` replaces the SDK's value on that event. In 4.x.x the SDK's value always won. A `null` `$process_person_profile` counts as unset. A `null` `$is_identified` sends the event without `$is_identified`.
- **Registered `$process_person_profile`.** A registered `$process_person_profile: false` now makes every event personless, also after `identify()`. A registered `true` processes anonymous users under `personProfiles: 'identified_only'`. Neither changes the `personProfiles` policy.
- **Identity events.** `$identify`, `$create_alias`, `$groupidentify`, `$merge_dangerously`, `$set`, and `$set_once` events leave off a registered `$process_person_profile`. In 4.x.x, registering `false` sent it on them, and PostHog dropped them, so `identify()`, `alias()`, and `group()` had no effect. A `before_send` hook can still set it, and so can a value passed on a `$set`, `$set_once`, or `$merge_dangerously` call.
- **The capture v1 option.** Person processing is sent as posthog-ios and posthog-android 4.x.x send it. An event that doesn't process the person gets the `process_person_profile: false` capture v1 option. One that does gets none, since PostHog processes the person by default. In 4.x.x every event carried a `$process_person_profile` property of `true` or `false`.
- **`before_send`.** Events carry no `$process_person_profile` property unless you set one, so `before_send` doesn't see it. Removing or changing `$process_person_profile` there doesn't make a personless event process the person.
- **Autocapture.** `$autocapture` events carry `$is_identified`, and get the `process_person_profile: false` option when the person isn't processed, like other events. Anonymous autocapture then follows `personProfiles: 'identified_only'`. In 4.x.x they carried neither, and PostHog processed the person.

### Check per-event groups

A `$groups` passed in the properties of `capture()`, `screen()`, or `captureException()` adds to the groups set with `group()` on that event. The passed key wins per group type.

In 4.x.x it was saved as if passed to `group()`. That reloaded feature flags and processed an anonymous user's person under `personProfiles: 'identified_only'`, and the event carried only the passed groups.

Now it applies to that event only. Call `group()` for groups that should stay on later events and count for feature flags.

A `$groups` passed to `identify()` is no longer saved either. In 4.x.x it was saved as if passed to `group()`.

### Update lifecycle filters

5.x.x captures app lifecycle events the way posthog-ios and posthog-android do:

- **Returns from the background.** A return from the background captures `Application Opened` with `from_background: true`. In 4.x.x it captured `Application Became Active`, which 5.x.x no longer sends. The `Application Opened` captured at launch carries `from_background: false`, so charts of `Application Opened` count more events after the upgrade.
- **Background launches.** A launch in the background, such as a background fetch on iOS, captures its `Application Opened` when the app first comes to the foreground, and none if it never does. In 4.x.x it was captured at launch on iOS. On Android, 4.x.x already waited for the first foreground.
- **`Application Backgrounded`.** It's captured once each time the app goes to the background. In 4.x.x a repeated `background` AppState callback captured it again.
- **Inactive to active.** Returning to `active` from `inactive` without going to the background, such as closing Control Center or a system dialog on iOS, captures nothing. In 4.x.x it captured `Application Became Active`.
- **Activity pauses on Android.** React Native reports an activity pause, such as a permission dialog, as going to the background. It captures `Application Backgrounded` and then `Application Opened` with `from_background: true`. posthog-android captures neither.

Replace `Application Became Active` in insights, cohorts, and actions with `Application Opened` where `from_background` is `true`. To keep counting launches only, filter `Application Opened` on `from_background` is not `true`. 4.x.x events have no `from_background`, so filtering on `false` drops them.

Data captured by 4.x.x keeps its `Application Became Active` events, so cover both events for date ranges that span the upgrade.

Survey display conditions and session replay event triggers match these events by name. One on `Application Became Active` no longer fires, and one on `Application Opened` also fires on every return from the background.

- **Surveys.** A `from_background` is not `true` property filter limits a survey to launches, but add it only once your users have upgraded. Survey property filters never match an event that lacks the property, even with is not, so 4.x.x installs stop showing that survey. During the rollout, use separate surveys for 4.x.x and 5.x.x instead.
- **Session replay triggers.** They can't filter on properties, so a trigger on `Application Opened` also starts recording on returns from the background.
- **Your code.** Update `before_send` and `on('capture')` code that checks these event names the same way.

### Check stored state

5.x.x keeps each project token's stored state in its own entry, `.posthog-rn-<token>.json` and `.posthog-rn-logs-<token>.json`, like posthog-ios and posthog-android. This holds with Expo's file system, AsyncStorage, and `customStorage` alike.

In 4.x.x every client shared `.posthog-rn.json` and `.posthog-rn-logs.json` whatever its token. Clients with different tokens overwrote each other's distinct ID, opt-out choice, feature flags, and queued events.

On the first launch of 5.x.x, the first client to load takes over the 4.x.x state:

- **The first client.** The 4.x.x state is written under that client's token's name, and the 4.x.x entry is removed once that write lands. A `customStorage` without the optional `removeItem` function gets an empty value instead of a removal.
- **Queued logs.** Logs that 4.x.x queued and hadn't sent are dropped.
- **Other tokens.** Clients with other tokens start with a new anonymous distinct ID. An app with one token keeps its users' state.
- **Opt-out with several tokens.** Only the first token to load keeps the 4.x.x opt-out choice, as in posthog-ios, which keeps opt-out per token. Clients of the other tokens start opted in, or at the `defaultOptIn` default, so call `optOut()` on each client that should stay opted out.

### Plan your rollback

If you go back to 4.x.x after upgrading, each user's stored PostHog state resets, since 4.x.x reads only the entries 5.x.x removed:

- **Distinct ID.** Users get a new anonymous distinct ID, so identified users are anonymous until `identify()` runs again.
- **Unsent data.** Unsent events and logs aren't sent.
- **Session and flags.** The session and cached feature flags reset.

> **Users who opted out are opted in again.** After a rollback, they're opted in, or set to the `defaultOptIn` default, until `optOut()` runs again. If you might roll back, keep the user's consent in your own storage and call `optOut()` from it at startup.

Upgrading to 5.x.x again keeps the state 5.x.x stored before the rollback. It drops what 4.x.x stored in between, including an opt-out made then.

## Follow ups

### Move to event options

Settings that tell PostHog how to process an event go in `options`, like posthog-ios 4.x.x and posthog-android 4.x.x. `capture()`, `screen()`, `identify()`, `setPersonProperties()`, `unsetPersonProperties()`, `alias()`, `group()`, `groupIdentify()`, `captureException()`, and `captureAi()` take them in their options argument:

```ts
// 4.x
posthog.capture('signed_up', { $process_person_profile: false })

// 5.0
posthog.capture('signed_up', {}, { options: { process_person_profile: false } })
```

| Legacy option property    | Option                    |
| ------------------------- | ------------------------- |
| `$process_person_profile` | `process_person_profile`  |
| `$cookieless_mode`        | `cookieless_mode`         |
| `$ignore_sent_at`         | `disable_skew_correction` |
| `$product_tour_id`        | `product_tour_id`         |

The legacy properties still work. They're sent as their options, with their values unchanged, and an option wins over its property. For values PostHog can't read, see [Check event values](#check-event-values).

`before_send` reads and changes options through `event.options`. A hook that returns a new event keeps them unless it sets `options`, and `options: {}` removes the ones passed on the call.

### Send AI events with captureAi

5.x.x adds `captureAi()`. It sends `$ai_generation`, `$ai_span`, `$ai_trace`, `$ai_embedding`, and other `$ai_` events to PostHog's AI endpoint, which accepts much larger events.

`capture()` still sends `$ai_` events to the analytics endpoint, so switch them to `captureAi()`:

```ts
// 4.x
posthog.capture('$ai_generation', { $ai_model: 'gpt-4o', $ai_trace_id: traceId })

// 5.0
posthog.captureAi('$ai_generation', { $ai_model: 'gpt-4o', $ai_trace_id: traceId })
```

`captureTraceFeedback()` and `captureTraceMetric()` now send their `$ai_feedback` and `$ai_metric` events through `captureAi()`, so a reverse proxy must serve `/i/v1/ai/events` for them (see [Prepare your proxy](#prepare-your-proxy)).

AI events have their own queue and options:

| Option                      | Default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `captureAiCompression`      | `'gzip'`. On iOS and Android, it needs `@posthog/react-native-plugin` 3.0.0 or later. Without the plugin, bodies go uncompressed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `captureAiMaxQueueSize`     | `100` events, and at most 50 MiB. The oldest are dropped first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `captureAiRequestTimeoutMs` | `60000`, in milliseconds. The native SDKs' `captureAiTimeout` is in seconds, so don't copy their value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `captureAiMaxEventBytes`    | Your project's size limit for AI events, which PostHog tells the SDK and the SDK keeps across launches, and 12000000 bytes until it does. Set it from 1 to 48000000 to send smaller events; the SDK uses the lower of the two and logs a warning once when your project's limit is lower. It counts the bytes of the event's serialized `properties`, as PostHog does. A larger event is sent without its `$ai_input`, `$ai_output`, `$ai_output_choices`, `$ai_input_state`, `$ai_output_state`, and `$ai_tools`, marked with `$ai_content_removal_reason: 'event_too_large'`. An event still too large is dropped and `captureAi()` returns `undefined`. Before the SDK finishes initializing, it returns the UUID and drops the event later. When PostHog refuses an event as too large, the SDK sends it once more without those properties. |

`flushAt`, `maxBatchSize`, and `flushInterval` apply to both queues. `disableCompression` doesn't affect AI events.

The SDK doesn't redact or truncate prompts, outputs, or media, so use `before_send` to strip them.

Where unsent AI events are kept depends on your storage:

- **Expo's file system.** It's the default where `expo-file-system` is installed. Unsent AI events are stored in the app's cache directory, which isn't backed up, and survive a restart. The OS may clear that directory when the device is low on space.
- **Other storage.** With any `customStorage`, AsyncStorage included, with `@react-native-async-storage/async-storage` as storage (the default without Expo's file system), or with `persistence: 'memory'`, they're kept in memory only. They're lost if the app is killed before they're sent.
