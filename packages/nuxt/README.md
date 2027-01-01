# PostHog Nuxt package

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Documentation

- [Nuxt library docs](https://posthog.com/docs/libraries/nuxt-js)

## Disabling the module

Set `posthogConfig.disabled` to `true` to turn the module off, for example in
development:

```ts
export default defineNuxtConfig({
  modules: ['@posthog/nuxt'],
  posthogConfig: {
    publicKey: '<ph_project_api_key>',
    disabled: process.env.NODE_ENV === 'development',
  },
})
```

When disabled, neither `posthog-js` nor `posthog-node` is loaded, so no events
or exceptions are sent and no sourcemaps are uploaded. The composables stay
available, so code that uses them keeps working: `usePostHog()`, `$posthog()`
and `getPostHogServerClient()` return `undefined`, and the feature flag
composables hold `undefined`.

## Lazy client loading

By default the module bundles `posthog-js` into the app's entry chunk and
initializes it before hydration. Set `posthogConfig.clientLoading` to `'lazy'`
to load `posthog-js` in a separate chunk once the app is ready (`onNuxtReady`),
which keeps it out of the JavaScript every page needs before it can hydrate.

Nuxt adds a low-priority `prefetch` hint for the lazy chunk, so the browser
may download it during hydration and have it cached by the time it runs.

In lazy mode:

- `usePostHog()` and `$posthog()` return `undefined` until `posthog-js` loads, so
  calls made before then, such as `usePostHog()?.capture(...)`, are skipped.
  Call `usePostHog()` when you need the client rather than keeping the result
  from component setup. To run something as soon as the client is available,
  such as `identify`, watch for it:

  ```ts
  const nuxtApp = useNuxtApp()
  watch(
    () => nuxtApp.$posthog?.(),
    (posthog) => posthog?.identify(userId),
    { immediate: true }
  )
  ```

- `useFeatureFlagEnabled`, `useFeatureFlagVariantKey`, and
  `useFeatureFlagPayload` return `undefined` until `posthog-js` loads, then
  update once flags arrive. Called outside a component or other Vue effect
  scope, such as in route middleware or a Nuxt plugin, they return the value at
  that moment and do not update.
- Autocapture, exception autocapture, and session recording start when
  `posthog-js` loads, so clicks, errors, and DOM changes before then aren't
  captured. The first `$pageview` is captured when `posthog-js` loads.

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
