# PostHog Nuxt package

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Documentation

- [Nuxt library docs](https://posthog.com/docs/libraries/nuxt-js)

## Lazy client loading

By default the module bundles `posthog-js` into the app's entry chunk and
initializes it before hydration. Set `posthogConfig.clientLoading` to `'lazy'`
to load `posthog-js` in a separate chunk once the app is ready (`onNuxtReady`),
which keeps it out of the JavaScript every page needs before it can hydrate.

Nuxt adds a low-priority `prefetch` hint for the lazy chunk, so the browser
may download it during hydration and have it cached by the time it runs.

In lazy mode:

- `usePostHog()` and `$posthog()` return `undefined` until `posthog-js` loads.
- `useQueuedPostHog()` returns a client for calls whose return value you don't need,
  such as `capture`, `identify`, `register`, and `group`. Calls made before
  `posthog-js` loads are queued and replayed in order once it initializes.
  After 100 queued calls, further calls are dropped, except consent, identity
  (`identify`, `alias`, `reset`, `group`, `resetGroups`), and session recording
  start/stop calls.
  If `posthog-js` fails to load, queued calls, including consent calls, are
  discarded, so persist consent choices in your app. In a Nuxt plugin, add
  `dependsOn: ['posthog-client']` so it runs after the PostHog plugin.
  Queued `capture` calls keep the time they were made, and the returned client
  keeps working after `posthog-js` loads. With eager loading, it returns the
  PostHog client. Queued calls are replayed after `init`, so to start opted
  out, set `clientConfig.opt_out_capturing_by_default`.
- `useFeatureFlagEnabled`, `useFeatureFlagVariantKey`, and
  `useFeatureFlagPayload` return the values from `clientConfig.bootstrap`, or
  `undefined` for flags that are not bootstrapped, and update once `posthog-js`
  loads and flags arrive. The same fallback applies during server rendering in
  both modes. Called outside a component or other Vue effect scope, such as
  in route middleware, they return the value at that moment and do not update.
- Autocapture and session recording start when `posthog-js` loads. Vue errors
  raised before then are queued with other calls when exception autocapture is
  enabled.

## Unsupported option values

`posthogConfig.clientConfig` and `posthogConfig.serverConfig` accept plain
data only. Nuxt serializes module options into its runtime config as JSON, which
drops functions such as `before_send`, strips the methods from class instances,
and turns a `RegExp` into an empty object. `nuxt dev` and `nuxt build` fail
when one of these options contains such a value. In `autocapture.url_allowlist`
and `autocapture.url_ignorelist`, write the pattern as a string. Flags such as
`i` are not kept. For a case-insensitive match, put both cases of each letter
in the pattern: `/private/i` becomes `'[Pp][Rr][Ii][Vv][Aa][Tt][Ee]'`. For other
options a string is an exact value, so a `RegExp` cannot be set in
`posthogConfig`.

## Server request context

Set `posthogConfig.serverConfig.requestContext` to `true` to add incoming
`X-PostHog-Distinct-ID` and `X-PostHog-Session-ID` values to the server request
context. The default is `false`. These headers are untrusted analytics context.
Never use them for authentication or authorization. Existing application context,
including its properties, takes precedence. Blank or absent IDs are omitted.

For application-owned OpenTelemetry spans, use the optional
`PostHogContextSpanProcessor` from `posthog-node/otel` with the existing server
client returned by `getPostHogServerClient()` from `@posthog/nuxt/server`.
The accessor returns `undefined` before the module's Nitro plugin starts and
after that client closes. Initialize the application's tracing setup after the
PostHog Nitro plugin and before requests start. Keep the application's existing
provider, exporters, processors, and sampler. This module does not create spans
or install OpenTelemetry. The Node SDK must include the shared context span
bridge before this integration is released.

The wrapper covers Nitro 2's H3 request handler and Nitro 3's fetch handler.
It adds context to an existing recording request span and to child spans started
inside the handler when the shared processor is installed. Work that the handler
starts, including detached background tasks, keeps the request context after the
handler returns or throws.
An error reported through Nitro's error hook uses the active application context
first, then the saved request context. Errors without either keep the existing
anonymous identity.
The server accessor is available only through its Node export.

## Questions?

### [Check out our community page.](https://posthog.com/posts)
